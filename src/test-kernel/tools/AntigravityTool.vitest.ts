/**
 * The `antigravity` tool over a real session and a real child process: a
 * script named `agy` on the search path that speaks the Agent Client
 * Protocol as the Antigravity CLI does.
 *
 * Failure modes:
 * - the turn's result never reaches the parent, or arrives without the
 *   session id a later call continues with;
 * - a launch that was not auto-approved lets the agent run what it asked
 *   permission for.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { layer } from '@effect/vitest';
import { Context, Effect } from 'effect';
import { afterEach, expect, vi } from 'vitest';

import { RunRegistry } from '@agent/runtime/runRegistry';
import { getRunRecords } from '@agent/storage/runOwnership';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { persistentTestSession } from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { AntigravitySessions } from '@texra/tools/agentCli/agentCliSessionStores';
import { AntigravityTool } from '@texra/tools/agentCli/antigravity';

/** An ACP agent: one command it asks permission for, then two chunks of one
 *  message that say how the request was answered. */
const FAKE_AGY = `#!/usr/bin/env node
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
const update = (update) => send({ method: 'session/update', params: { sessionId: 's-1', update } });
let prompt;
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's-1' } });
  else if (m.method === 'session/set_mode') send({ id: m.id, result: {} });
  else if (m.method === 'session/prompt') {
    prompt = m.id;
    update({ sessionUpdate: 'tool_call', toolCallId: 'c-1', kind: 'execute', title: 'ls', status: 'pending' });
    send({ id: 'p-1', method: 'session/request_permission', params: { sessionId: 's-1', toolCall: { title: 'ls' }, options: [{ optionId: 'yes', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }] } });
  } else if (m.id === 'p-1') {
    update({ sessionUpdate: 'tool_call_update', toolCallId: 'c-1', status: 'failed' });
    update({ sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text: 'answered: ' } });
    update({ sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text: m.result.outcome.optionId } });
    send({ id: prompt, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 2, cachedReadTokens: 5 } } });
  }
});
`;

afterEach(() => {
  vi.unstubAllEnvs();
});

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'antigravity tool',
  (it) => {
    it.layer(FakeHost.layer({}), { buildPerTest: true })((it) => {
      it.effect.skipIf(process.platform === 'win32')(
        'delivers the turn with its session id, and refuses what the agent asks for',
        () =>
          Effect.gen(function* () {
            const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-agy-'));
            fs.writeFileSync(path.join(bin, 'agy'), FAKE_AGY, { mode: 0o755 });
            vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
            const session = yield* persistentTestSession();
            const parentId = yield* publishTestRunStart(session);
            const result = yield* callTool(AntigravityTool, {
              prompt: 'List the files.',
            }).pipe(
              Effect.provideService(
                AntigravitySessions,
                () => Effect.undefined,
              ),
              Effect.provide(
                nativeToolTestLayer({
                  run: { session, runId: parentId, toolPolicy: {} },
                }),
              ),
            );
            const runId = /Run ID: ([\w-]+)/.exec(JSON.stringify(result))?.[1];
            expect(runId).toBeDefined();
            const registry = Context.get(session, RunRegistry);
            yield* registry.get(runId as never)?.drained ?? Effect.void;
            const report = yield* getRunRecords(runId as never)
              .readReport()
              .pipe(Effect.provide(session));
            expect(report).toContain('answered: no');
            expect(report).toContain('s-1');
            expect(report).toContain('Refused, as this launch was not');
          }),
      );
    });
  },
);
