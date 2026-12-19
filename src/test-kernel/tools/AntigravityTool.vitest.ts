/**
 * The `antigravity` tool over a real session and a real child process: a
 * script named `agy` on the search path that speaks the Agent Client
 * Protocol as the Antigravity CLI does.
 *
 * Failure modes:
 * - the turn's result never reaches the parent, or arrives without the
 *   session id a later call continues with;
 * - a launch that was not auto-approved lets the agent run what it asked
 *   permission for;
 * - a tool call first heard of as it ends stores its card's end twice;
 * - an empty session id is taken as a session to resume;
 * - a task Antigravity answers itself takes no second message, or answers
 *   it in a new session that has forgotten the first.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { layer } from '@effect/vitest';
import { Context, Effect, Schedule } from 'effect';
import { afterEach, expect, vi } from 'vitest';

import { RunRegistry } from '@agent/runtime/runRegistry';
import { readRunReport } from '@agent/storage/runOwnership';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { persistentTestSession } from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { SessionLog } from '@shared/session/runHistory';
import { AntigravitySessions } from '@texra/tools/agentCli/agentCliSessionStores';
import { antigravityCli } from '@texra/tools/agentCli/antigravity';
import { texraHosted } from '@test/support/texraApp';
import { sessionHandleOf, TestSession } from '@test/support/testKernel';

/** An ACP agent: one command it asks permission for, one step first heard of
 *  as it ends, then two chunks of one message that say how the request was
 *  answered, whether the session was resumed, and what it was asked. */
const FAKE_AGY = `#!/usr/bin/env node
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const update = (update) => send({ method: 'session/update', params: { sessionId: 's-1', update } });
let prompt;
let text;
let session = 'new session';
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's-1' } });
  else if (m.method === 'session/resume') { session = 'resumed ' + m.params.sessionId; send({ id: m.id, result: {} }); }
  else if (m.method === 'session/set_mode') send({ id: m.id, result: {} });
  else if (m.method === 'session/prompt') {
    prompt = m.id;
    text = m.params.prompt[0].text;
    update({ sessionUpdate: 'tool_call', toolCallId: 'c-1', kind: 'execute', title: 'ls', status: 'pending' });
    send({ id: 'p-1', method: 'session/request_permission', params: { sessionId: 's-1', toolCall: { title: 'ls' }, options: [{ optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } });
  } else if (m.id === 'p-1') {
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'c-1', status: 'failed' });
    update({ sessionUpdate: 'tool_call', toolCallId: 'c-2', kind: 'read', title: 'README.md', status: 'completed' });
    update({ sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text: 'answered: ' } });
    update({ sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text: m.result.outcome.optionId + ', ' + session + ', asked: ' + text } });
    send({ id: prompt, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 2, cachedReadTokens: 5 } } });
  }
});
`;

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Put {@link FAKE_AGY} first on the search path. */
const installFakeAgy = () => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-agy-'));
  fs.writeFileSync(path.join(bin, 'agy'), FAKE_AGY, { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
};

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'antigravity tool',
  (it) => {
    it.layer(FakeHost.layer({}), { buildPerTest: true })((it) => {
      it.effect.skipIf(process.platform === 'win32')(
        'delivers the turn with its session id, and refuses what the agent asks for',
        () =>
          Effect.gen(function* () {
            installFakeAgy();
            const session = yield* persistentTestSession();
            const parentId = yield* publishTestRunStart(session);
            const result = yield* callTool(antigravityCli.tool, {
              prompt: 'List the files.',
            }).pipe(
              Effect.provideService(
                AntigravitySessions,
                () => Effect.undefined,
              ),
              Effect.provide(
                nativeToolTestLayer({
                  run: { session, runId: parentId },
                }),
              ),
            );
            const runId = /Run ID: ([\w-]+)/.exec(JSON.stringify(result))?.[1];
            expect(runId).toBeDefined();
            const registry = Context.get(session, RunRegistry);
            yield* registry.get(runId as never)?.drained ?? Effect.void;
            const log = Context.get(session, SessionLog);
            const facts = yield* log.facts(runId as never);
            const report = yield* readRunReport(facts).pipe(
              Effect.provide(session),
            );
            expect(report).toContain('answered: no');
            expect(report).toContain('s-1');
            expect(report).toContain('Refused, as this launch was not');
            const cards = yield* log.rows(runId as never, [
              'tool.start',
              'tool.end',
            ]);
            const step = cards.find(
              (row) =>
                row.type === 'tool.start' &&
                row.toolName === 'antigravity_step',
            );
            expect(
              cards.filter(
                (row) => row.type === 'tool.end' && row.logId === step?.logId,
              ),
            ).toHaveLength(1);
          }),
      );
      it.effect.skipIf(process.platform === 'win32')(
        'starts a new session for an empty session id',
        () =>
          Effect.gen(function* () {
            installFakeAgy();
            const session = yield* persistentTestSession();
            const parentId = yield* publishTestRunStart(session);
            // Every session counts as busy: a call that claims one fails.
            const result = yield* callTool(antigravityCli.tool, {
              prompt: 'List the files.',
              session_id: '',
            }).pipe(
              Effect.provideService(
                AntigravitySessions,
                () => Effect.undefined,
              ),
              Effect.provide(
                nativeToolTestLayer({
                  run: { session, runId: parentId },
                }),
              ),
            );
            const runId = /Run ID: ([\w-]+)/.exec(JSON.stringify(result))?.[1];
            expect(runId).toBeDefined();
            const registry = Context.get(session, RunRegistry);
            yield* registry.get(runId as never)?.drained ?? Effect.void;
            const facts = yield* Context.get(session, SessionLog).facts(
              runId as never,
            );
            const report = yield* readRunReport(facts).pipe(
              Effect.provide(session),
            );
            expect(report).toContain('answered: no, new session');
          }),
      );
    });
  },
);

layer(texraHosted, { excludeTestServices: true })(
  "antigravity as a task's own agent",
  (it) => {
    it.effect.skipIf(process.platform === 'win32')(
      'answers a second message in the session of the first',
      () =>
        Effect.gen(function* () {
          installFakeAgy();
          const session = yield* TestSession.open(undefined, {
            persistent: true,
            answeredFromView: true,
          });
          const handle = yield* sessionHandleOf(session);
          const run = yield* session.start({
            externalAgent: 'antigravity',
            system: '',
            model: 'google/antigravity',
            instruction: 'First question',
          });
          const log = Context.get(handle, SessionLog);
          const report = log
            .facts(run.runId)
            .pipe(Effect.flatMap(readRunReport), Effect.provide(handle));
          // Sent while the first turn runs: it waits for the next turn.
          yield* session.request({
            kind: 'followUp.send',
            runId: run.runId,
            text: 'Second question',
          });
          const second = yield* report.pipe(
            Effect.filterOrFail((text) => text?.includes('Second') === true),
            Effect.retry({
              schedule: Schedule.spaced('50 millis'),
              times: 200,
            }),
          );
          expect(second).toContain('resumed s-1, asked: Second question');
          const transcript = JSON.stringify(yield* log.display(run.runId));
          expect(transcript).toContain('asked: First question');
          expect(transcript).toContain('asked: Second question');
        }),
    );
  },
);
