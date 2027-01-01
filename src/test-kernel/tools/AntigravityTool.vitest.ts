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
 * - an auto-approved launch cancels what the agent asked for and nobody is
 *   told;
 * - a tool call first heard of as it ends stores its card's end twice;
 * - an empty session id is taken as a session to resume;
 * - a task Antigravity answers itself takes no second message, or answers
 *   it in a new session that has forgotten the first;
 * - a message after a Stop that cut the first turn reaches a new session
 *   alone, without the task it is about;
 * - a resume of such a task whose opening fails after activating it leaves
 *   the task activated with no end;
 * - its chat cannot reach the project's other chats, or never gets their
 *   answer;
 * - a message to another project goes out unasked because the policy
 *   approves everything, or goes out after the user declined it;
 * - a sender in another project is taken for a run of the recipient's.
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { layer } from '@effect/vitest';
import { Context, Effect, Layer, Schema, Stream } from 'effect';
import { afterEach, assert, expect, vi } from 'vitest';

import type { LocalSession } from '@texra-ai/worldline';
import { ToolCatalog } from '@texra-ai/worldline/plugins';
import { CommitOrdinalSchema, RunIdSchema, type RunId } from '@shared/schemas';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { readRunReport } from '@agent/storage/runOwnership';
import { queueMessage } from '@agent/followUp/Inbox';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import {
  publishTestRunStart,
  setTestApprovalPolicy,
} from '@test/support/sessionTestUtils';
import {
  failNextAppend,
  persistentTestSession,
} from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { SessionLog } from '@shared/session/runHistory';
import { atRest, runViewOf } from '@shared/session/sessionView';
import { AntigravitySessions } from '@texra/tools/agentCli/agentCliSessionStores';
import {
  antigravityCli,
  AntigravityQuota,
} from '@texra/tools/agentCli/antigravity';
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

/** An ACP agent whose prompt `call <json>` is one call of the `sessions`
 *  tool over the MCP server it was handed, answered with the call's text. */
const FAKE_MCP_AGY = `#!/usr/bin/env node
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
let server;
async function callSessions(args) {
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: server.headers[0].value };
  const rpc = async (id, method, params) => {
    const response = await fetch(server.url, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) });
    const session = response.headers.get('mcp-session-id');
    if (session) headers['mcp-session-id'] = session;
    return id === undefined ? undefined : (await response.json()).result;
  };
  const init = await rpc(1, 'initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1' }, capabilities: {} });
  headers['mcp-protocol-version'] = init.protocolVersion;
  await rpc(undefined, 'notifications/initialized', {});
  const { content } = await rpc(2, 'tools/call', { name: 'sessions', arguments: args });
  return content[0].text;
}
require('node:readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
  else if (m.method === 'session/prompt') {
    const asked = m.params.prompt[0].text;
    const text = asked.startsWith('call ') ? await callSessions(JSON.parse(asked.slice(5))).catch(String) : 'heard: ' + asked;
    send({ method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text } } } });
    send({ id: m.id, result: { stopReason: 'end_turn' } });
  } else if (m.method) {
    [server] = m.params.mcpServers ?? [server];
    send({ id: m.id, result: { sessionId: 's-1' } });
  }
});
`;

afterEach(() => {
  vi.unstubAllEnvs();
});

/** Put an `agy` that runs `script` first on the search path. */
const installFakeAgy = (script = FAKE_AGY) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-agy-'));
  fs.writeFileSync(path.join(bin, 'agy'), script, { mode: 0o755 });
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
};

/** An `agy` that states `version`, answers `usage` as 1.5.22 does, and
 *  records what it was run with beside itself. Its answer has a log line
 *  before it, a window with no reset scheduled and a window the account is
 *  not metered by. */
const installUsageAgy = (version: string) => {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-agy-'));
  fs.writeFileSync(
    path.join(bin, 'agy'),
    `#!/usr/bin/env node
const args = process.argv.slice(2).join(' ');
require('node:fs').appendFileSync(__dirname + '/calls', args + '\\n');
if (args === '--version') console.log('agy ${version}');
if (args === 'usage --output-format json') {
  console.log('Checking the sign-in...');
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups: [
    { name: 'Gemini models', buckets: [
      { id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.25, reset_time: '2100-01-01T12:00:00Z' },
      { id: 'gemini-5h', window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
      { id: '3p-5h', window: '5h', remaining_fraction: 0, disabled: true }
    ] }
  ] } } }));
}
`,
    { mode: 0o755 },
  );
  vi.stubEnv('PATH', `${bin}${path.delimiter}${process.env.PATH}`);
  return () => fs.readFileSync(path.join(bin, 'calls'), 'utf8');
};

/** One call of the tool on `input`, its turn run to its end: the run it
 *  started, the log that holds it, and what it reports. */
const runTurn = Effect.fn('test.runTurn')(function* (input: object) {
  const session = yield* persistentTestSession();
  const parentId = yield* publishTestRunStart(session);
  // Every session counts as busy: a call that claims one fails.
  const result = yield* callTool(antigravityCli.tool, input).pipe(
    Effect.provideService(AntigravitySessions, () => Effect.undefined),
    Effect.provide(nativeToolTestLayer({ run: { session, runId: parentId } })),
  );
  const named = /Run ID: ([\w-]+)/.exec(JSON.stringify(result))?.[1];
  const runId = Schema.decodeUnknownSync(RunIdSchema)(named);
  yield* Context.get(session, RunRegistry).get(runId)?.drained ?? Effect.void;
  const log = Context.get(session, SessionLog);
  const report = yield* readRunReport(yield* log.facts(runId)).pipe(
    Effect.provide(session),
  );
  return { runId, log, report };
});

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'antigravity tool',
  (it) => {
    it.layer(FakeHost.layer({}), { buildPerTest: true })((it) => {
      // An `agy` before 1.5.22 has no `usage` command and may take the
      // word for a prompt, so it is asked its version and nothing else.
      it.effect.skipIf(process.platform === 'win32')(
        "asks the CLI for its account's quota only when its version answers it",
        () =>
          Effect.gen(function* () {
            const [agent] = Object.values(antigravityCli.plugin.externalAgents);
            assert(agent?.quota);
            const quota = agent.quota.pipe(
              Effect.provide(AntigravityQuota.layer),
              Effect.provideService(
                AntigravitySessions,
                () => Effect.undefined,
              ),
              Effect.provide(nativeToolTestLayer()),
            );

            const early = installUsageAgy('1.5.21');
            expect(yield* quota).toStrictEqual({
              unknown:
                'Antigravity CLI 1.5.21 cannot report its quota; 1.5.22 or later can.',
            });
            expect(early()).toBe('--version\n');

            installUsageAgy('1.6.0');
            expect(yield* quota).toMatchObject({
              windows: [
                {
                  name: 'weekly',
                  model: 'Gemini models',
                  percentUsed: 75,
                  resetAt: 4102488000000,
                  windowMinutes: 10080,
                },
                {
                  name: '5h',
                  model: 'Gemini models',
                  percentUsed: 0,
                  windowMinutes: 300,
                },
              ],
            });
          }),
      );
      it.effect.skipIf(process.platform === 'win32')(
        'delivers the turn with its session id, and refuses what the agent asks for',
        () =>
          Effect.gen(function* () {
            installFakeAgy();
            const { runId, log, report } = yield* runTurn({
              prompt: 'List the files.',
            });
            expect(report).toContain('answered: no');
            expect(report).toContain('s-1');
            expect(report).toContain('Refused, as this launch was not');
            const cards = yield* log.rows(runId, ['tool.start', 'tool.end']);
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
            const { report } = yield* runTurn({
              prompt: 'List the files.',
              session_id: '',
            });
            expect(report).toContain('answered: no, new session');
          }),
      );
      it.effect.skipIf(process.platform === 'win32')(
        'says so when an auto-approved launch cannot allow what the agent asks for',
        () =>
          Effect.gen(function* () {
            yield* setTestApprovalPolicy('yolo');
            installFakeAgy(FAKE_AGY.replace('allow_once', 'allow_always'));
            const { report } = yield* runTurn({ prompt: 'List the files.' });
            expect(report).toContain('answered: undefined');
            expect(report).toContain('offered no way to allow it once');
          }),
      );
    });
  },
);

// A first install leaves the plugin off.
const switchedOn = Layer.tap(texraHosted, (process) =>
  Context.get(process, ToolCatalog).setEnabled('antigravity', true),
);

layer(switchedOn, { excludeTestServices: true })(
  "antigravity as a task's own agent",
  (it) => {
    const transcript = (session: LocalSession, runId: RunId) =>
      Effect.gen(function* () {
        const handle = yield* sessionHandleOf(session);
        const log = Context.get(handle, SessionLog);
        return JSON.stringify(yield* log.display(runId));
      });
    const waitForReply = (session: LocalSession, runId: RunId, text: string) =>
      session.view.listingsFor([runId]).pipe(
        Stream.filter((listing) => {
          const run = runViewOf(listing, runId);
          return run !== undefined && atRest(run);
        }),
        Stream.mapEffect(() => transcript(session, runId)),
        Stream.filter((rows) => rows.includes(text)),
        Stream.runHead,
        Effect.flatMap((rows) => Effect.fromOption(rows)),
        Effect.timeout('10 seconds'),
      );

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
          const rows = yield* waitForReply(
            session,
            run.runId,
            'asked: Second question',
          );
          expect(yield* report).toContain(
            'resumed s-1, asked: Second question',
          );
          expect(rows).toContain('asked: First question');
        }),
    );

    it.effect.skipIf(process.platform === 'win32')(
      'asks the task again beside the message that follows a stopped first turn',
      () =>
        Effect.gen(function* () {
          // Its first turn never answers, so it keeps no session.
          installFakeAgy(
            FAKE_AGY.replace(
              "} else if (m.id === 'p-1') {",
              "} else if (m.id === 'p-1' && text !== 'First question') {",
            ),
          );
          const session = yield* TestSession.open(undefined, {
            persistent: true,
            answeredFromView: true,
          });
          const handle = yield* sessionHandleOf(session);
          const log = Context.get(handle, SessionLog);
          const { runId, result } = yield* session.start({
            externalAgent: 'antigravity',
            system: '',
            model: 'google/antigravity',
            instruction: 'First question',
          });
          // The turn is under way once its first step has a card.
          yield* session.view.eventBatches(CommitOrdinalSchema.make(0)).pipe(
            Stream.filter(({ rows }) =>
              rows.some(({ type }) => type === 'tool.start'),
            ),
            Stream.runHead,
            Effect.timeout('5 seconds'),
          );
          yield* session.request({ kind: 'run.stop', runId, reason: 'user' });
          yield* result;
          yield* session.request({
            kind: 'followUp.send',
            runId,
            text: 'Use induction instead.',
          });
          yield* waitForReply(session, runId, 'answered: ');
          const report = yield* log
            .facts(runId)
            .pipe(Effect.flatMap(readRunReport), Effect.provide(handle));
          expect(report).toContain(
            'new session, asked: First question\n\nUse induction instead.',
          );
        }),
    );

    // A service matches one reply to each delivery. The resumed turn read
    // both deliveries, so the second had no reply of its own.
    it.effect.skipIf(process.platform === 'win32')(
      'answers each delivered message in a turn of its own',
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
          // Sent while the first turn runs: they wait for the turns after it.
          for (const deliveryId of ['d-1', 'd-2'])
            yield* session.request({
              kind: 'followUp.send',
              runId: run.runId,
              text: `Delivery ${deliveryId}`,
              messageSource: {
                service: 'chat',
                deliveryId,
                place: 'DM',
                workspace: 'team',
              },
            });
          yield* session.view.listingsFor([run.runId]).pipe(
            Stream.filter((listing) => {
              const view = runViewOf(listing, run.runId);
              return view !== undefined && atRest(view);
            }),
            Stream.runHead,
            Effect.timeout('10 seconds'),
          );
          const log = Context.get(handle, SessionLog);
          expect(yield* log.rows(run.runId, ['run.activate'])).toHaveLength(3);
        }),
    );

    it.effect.skipIf(process.platform === 'win32')(
      'leaves its last end standing when a resume fails as it takes its input',
      () =>
        Effect.gen(function* () {
          installFakeAgy();
          const { roots } = yield* FakeHost;
          const session = yield* TestSession.open(undefined, {
            persistent: true,
            answeredFromView: true,
          });
          const handle = yield* sessionHandleOf(session);
          const log = Context.get(handle, SessionLog);
          const run = yield* session.start({
            externalAgent: 'antigravity',
            system: '',
            model: 'google/antigravity',
            instruction: 'First question',
          });
          yield* run.result;
          yield* Context.get(handle, RunRegistry).awaitDrained(run.runId);
          const ended = yield* log.facts(run.runId);
          // Two faults: a wake that sees the message fails as this resume
          // does, and neither can answer it.
          yield* failNextAppend(roots.storage, 'followup.consumed');
          yield* failNextAppend(roots.storage, 'followup.consumed');
          // Queued past the inbox, which would wake the run for it.
          yield* log
            .transact((append) =>
              Effect.flatMap(
                queueMessage(log, run.runId, {
                  text: 'Second question',
                  from: { kind: 'user' },
                }),
                append,
              ),
            )
            .pipe(Effect.orDie);
          const resumed = yield* Effect.exit(session.resume(run.runId));
          expect(resumed._tag).toBe('Failure');
          const facts = yield* log.facts(run.runId);
          expect(facts?.activation?.commit).toBe(ended?.activation?.commit);
          expect(facts?.end).not.toBeNull();
          expect((yield* log.inbox(run.runId)).followUps).toHaveLength(1);
        }),
    );

    it.effect.skipIf(process.platform === 'win32')(
      'messages chats of its project freely and of another project once approved',
      () =>
        Effect.gen(function* () {
          installFakeAgy(FAKE_MCP_AGY);
          const { roots } = yield* FakeHost;
          const project = fs.mkdtempSync(path.join(os.tmpdir(), 'there-'));
          const options = { persistent: true, answeredFromView: true };
          const here = yield* TestSession.open(
            { ...roots, workspace: roots.workspace ?? os.tmpdir() },
            options,
          );
          const there = yield* TestSession.open(
            { ...roots, workspace: project, storage: path.join(project, 's') },
            options,
          );
          const answer = { action: 'reject' as 'reject' | 'approve' };
          const asked: string[] = [];
          yield* here.attach({
            approve: (request) =>
              Effect.sync(() => {
                asked.push(JSON.stringify(request.payload));
                return { ...answer };
              }),
          });
          const chat = (session: typeof here, instruction: string) =>
            session.start({
              externalAgent: 'antigravity',
              system: '',
              tools: ['sessions'],
              model: 'google/antigravity',
              instruction,
            });
          const call = (args: object) =>
            chat(here, `call ${JSON.stringify(args)}`).pipe(
              Effect.flatMap((run) =>
                Effect.map(run.result, ({ output }) => ({
                  runId: run.runId,
                  text: output.response,
                })),
              ),
            );
          const local = yield* chat(here, 'Local');
          const remote = yield* chat(there, 'Remote');
          yield* Effect.all([local.result, remote.result]);

          const sent = yield* call({
            action: 'send',
            id: local.runId,
            message: 'ping here',
          });
          expect(sent.text).toContain('Queued to');
          yield* waitForReply(here, local.runId, 'heard: <run-message');
          // The answer comes back to the chat that asked.
          const reply = yield* waitForReply(
            here,
            sent.runId,
            'heard: <antigravity-result',
          );
          expect(asked).toEqual([]);
          // The report repeats the question's words, not its envelope.
          expect(reply).toMatch(
            /heard: <antigravity-result [^>]*prompt=\\+"ping here\\+"/,
          );
          const newest = yield* call({
            action: 'read',
            id: local.runId,
            limit: 1,
          });
          expect(newest.text).toContain('heard: ');
          expect(newest.text).toContain('ping here');

          const list = yield* call({ action: 'list', project });
          expect(list.text).toContain(remote.runId);
          const across = {
            action: 'send',
            id: remote.runId,
            message: 'ping there',
          };
          const declined = yield* call(across);
          expect(declined.text).toContain('was not sent');
          expect(asked).toHaveLength(1);
          expect(asked[0]).toContain('ping there');
          expect(yield* transcript(there, remote.runId)).not.toContain(
            'ping there',
          );
          answer.action = 'approve';
          const crossed = yield* call(across);
          expect(crossed.text).toContain('Queued to');
          const rows = yield* waitForReply(
            there,
            remote.runId,
            'heard: <run-message',
          );
          expect(rows).toContain(crossed.runId);
          expect(rows).toContain('elsewhere');
          // The one approval covers the answer, which comes back by itself.
          yield* waitForReply(
            here,
            crossed.runId,
            'heard: <antigravity-result',
          );
          expect(asked).toHaveLength(2);
        }),
      30_000,
    );
  },
);
