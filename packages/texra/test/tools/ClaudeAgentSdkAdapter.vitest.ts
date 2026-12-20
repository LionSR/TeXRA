// Claude Agent SDK boundary: the run's usage and cost are summed from the
// SDK's authoritative per-model usage, nested model calls included, and a
// resumed session's turn counts only what it spent itself.

// Standard library imports
import { writeFileSync } from 'node:fs';

// Third-party imports
import { layer } from '@effect/vitest';
import { Cache, Effect, Layer, Stream } from 'effect';
import { assert, describe, expect, it } from 'vitest';

// Local imports
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import {
  FakeHost,
  sessionHandleOf,
  SessionGraph,
  TestSession,
} from '@test/support/testKernel';
import { memoryWorkflow } from '@texra-ai/worldline/builtins';
import { runViewOf } from '@texra-ai/worldline/schemas';
import {
  ClaudeAccountLimits,
  claudeResultSpend,
  claudeTurnUsage,
} from '@texra/tools/agentCli/claudeAgent';
import { claudeAgent } from '@texra/tools/agentCli/claudeAgentPlugin';
import { CliBinaries } from '@texra/tools/agentCli/vendorPackages';

/** The Claude Code plugin with `binary` as the CLI it finds. */
const claudeAt = (binary: string) => ({
  ...claudeAgent,
  processLayer: Layer.merge(
    Layer.effect(
      CliBinaries,
      Cache.make({
        capacity: 1,
        lookup: () => Effect.succeed<string | undefined>(binary),
      }),
    ),
    ClaudeAccountLimits.layer,
  ),
});

describe('Claude Agent SDK adapter', () => {
  it('folds authoritative modelUsage across main and nested model calls', () => {
    const spend = claudeResultSpend({
      main: {
        inputTokens: 100,
        outputTokens: 20,
        cacheReadInputTokens: 40,
        cacheCreationInputTokens: 5,
        costUSD: 0.01,
      },
      subagent: {
        inputTokens: 70,
        outputTokens: 30,
        cacheReadInputTokens: 10,
        cacheCreationInputTokens: 2,
        costUSD: 0.02,
      },
    });

    expect(spend && claudeTurnUsage(spend, undefined)).toEqual({
      inputTokens: 227,
      outputTokens: 50,
      cachedInputTokens: 50,
      cacheMissInputTokens: 177,
      cacheWriteTokens: 7,
      cost: 0.03,
    });
  });

  it("counts a resumed session's turn apart from the total its transcript saved", () => {
    // A resumed session's result carries the earlier turns' spend too.
    const before = {
      inputTokens: 100,
      outputTokens: 10,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
      costUSD: 0.25,
    };
    const after = {
      inputTokens: 250,
      outputTokens: 30,
      cacheReadInputTokens: 40,
      cacheCreationInputTokens: 0,
      costUSD: 0.75,
    };

    expect(claudeTurnUsage(after, before)).toEqual({
      inputTokens: 190,
      outputTokens: 20,
      cachedInputTokens: 40,
      cacheMissInputTokens: 150,
      cost: 0.5,
    });
  });
});

// The SDK can emit a result before exiting with an error. A billed turn
// established a session. A failed startup can name one that never existed.
layer(FakeHost.layer(), { excludeTestServices: true })(
  'Claude Code task',
  (it) => {
    it.effect.skipIf(process.platform === 'win32')(
      'keeps the billed session through a failed Claude Code restart',
      () =>
        Effect.gen(function* () {
          const binary = (yield* FakeHost).path('claude');
          const sessionId = '10000000-0000-4000-8000-000000000001';
          writeFileSync(
            binary,
            `#!/usr/bin/env node
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { type, request_id, message } = JSON.parse(line);
  if (type === 'control_request') console.log(JSON.stringify({
    type: 'control_response', response: { subtype: 'success', request_id, response: {} }
  }));
  if (type !== 'user') return;
  console.log(JSON.stringify(message.content[0].text === 'Continue.' ? {
    type: 'result', subtype: 'error_during_execution', is_error: true,
    session_id: '20000000-0000-4000-8000-000000000002', modelUsage: {},
    startup_failure_reason: 'config_file_invalid', errors: ['Invalid config']
  } : {
    type: 'result', subtype: 'success', is_error: true, session_id: '${sessionId}',
    result: 'API error after a tool call', permission_denials: [],
    modelUsage: { main: { inputTokens: 100, outputTokens: 8,
      cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 0.00028 } }
  }));
  process.exitCode = 1;
  process.stdin.destroy();
});
`,
            { mode: 0o755 },
          );
          yield* Effect.gen(function* () {
            const session = yield* TestSession.open(undefined, {
              persistent: true,
            });
            const run = yield* session.start({
              externalAgent: 'claude_code',
              system: '',
              model: 'anthropic/claude-sonnet-5-5',
              instruction: 'Read the project.',
            });
            expect(yield* run.result).toMatchObject({
              outcome: 'failed',
              error: {
                message: expect.stringContaining('API error after a tool call'),
              },
              usage: { inputTokens: 100, outputTokens: 8, cost: 0.00028 },
            });
            expect(yield* session.records.readReport(run.runId)).toContain(
              `session-id="${sessionId}"`,
            );

            const after = session.view.head();
            yield* session.request({
              kind: 'followUp.send',
              runId: run.runId,
              text: 'Continue.',
            });
            yield* session.view.eventBatches(after).pipe(
              Stream.filter((batch) =>
                batch.rows.some(
                  (row) =>
                    row.type === 'run.end' && row.aggregateId === run.runId,
                ),
              ),
              Stream.runHead,
            );
            const report = yield* session.records.readReport(run.runId);
            expect(report).toContain('Invalid config');
            expect(report).toContain(`session-id="${sessionId}"`);
          }).pipe(
            Effect.scoped,
            Effect.provide(
              SessionGraph.with({
                plugins: [claudeAt(binary)],
              }),
            ),
          );
        }),
    );

    // The CLI guesses the person's next message after its result, when the
    // launch asked. The run's end keeps it until the next turn starts.
    it.effect.skipIf(process.platform === 'win32')(
      "offers Claude Code's guess at the next message until the next turn",
      () =>
        Effect.gen(function* () {
          const binary = (yield* FakeHost).path('claude');
          const sessionId = '30000000-0000-4000-8000-000000000003';
          writeFileSync(
            binary,
            `#!/usr/bin/env node
let asked = false;
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { type, request_id, request, message } = JSON.parse(line);
  if (type === 'control_request') {
    if (request.subtype === 'initialize') asked = request.promptSuggestions === true;
    console.log(JSON.stringify({
      type: 'control_response', response: { subtype: 'success', request_id, response: {} }
    }));
  }
  if (type !== 'user') return;
  console.log(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, session_id: '${sessionId}',
    result: 'Done.', permission_denials: [], modelUsage: {}
  }));
  if (asked && message.content[0].text !== 'Continue.') console.log(JSON.stringify({
    type: 'prompt_suggestion', suggestion: ' Run the tests\\n again ',
    uuid: '40000000-0000-4000-8000-000000000004', session_id: '${sessionId}'
  }));
  process.stdin.destroy();
});
`,
            { mode: 0o755 },
          );
          yield* Effect.gen(function* () {
            const session = yield* TestSession.open(undefined, {
              persistent: true,
            });
            const run = yield* session.start({
              externalAgent: 'claude_code',
              system: '',
              model: 'anthropic/claude-sonnet-5-5',
              instruction: 'Fix the proof.',
            });
            expect(yield* run.result).toMatchObject({ outcome: 'completed' });
            const offered = () =>
              runViewOf(session.view.current().listing, run.runId)
                ?.suggestedFollowUp;
            expect(offered()).toBe('Run the tests again');

            const after = session.view.head();
            yield* session.request({
              kind: 'followUp.send',
              runId: run.runId,
              text: 'Continue.',
            });
            yield* session.view.eventBatches(after).pipe(
              Stream.filter((batch) =>
                batch.rows.some(
                  (row) =>
                    row.type === 'run.end' && row.aggregateId === run.runId,
                ),
              ),
              Stream.runHead,
            );
            expect(offered()).toBeNull();
          }).pipe(
            Effect.scoped,
            Effect.provide(
              SessionGraph.with({
                plugins: [claudeAt(binary)],
              }),
            ),
          );
        }),
    );

    // A turn billed to a claude.ai plan names the window its request
    // counted against. The plugin keeps it, and `resources` states it. The
    // event does not say whose window it is, so what is kept must be the
    // windows of the account the latest turn was signed in to, alone:
    // - a second window of the same account joins the first;
    // - another account's window replaces the earlier account's windows,
    //   not only the one of the same name;
    // - an account that named no window answers with none.
    it.effect.skipIf(process.platform === 'win32')(
      'reports the quota Claude Code states for its own account',
      () =>
        Effect.gen(function* () {
          const binary = (yield* FakeHost).path('claude');
          const sessionId = '50000000-0000-4000-8000-000000000005';
          // What the CLI's next start answers: who is signed in, and the
          // window its turn names.
          const signedIn = (
            name: string,
            window?: { rateLimitType: string; utilization: number },
          ) =>
            writeFileSync(
              `${binary}.turn`,
              JSON.stringify({
                account: {
                  email: `${name}@example.com`,
                  organization: `Organization ${name}`,
                },
                window,
              }),
            );
          writeFileSync(
            binary,
            `#!/usr/bin/env node
const turn = JSON.parse(require('node:fs').readFileSync(__filename + '.turn', 'utf8'));
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { type, request_id, request } = JSON.parse(line);
  if (type === 'control_request') console.log(JSON.stringify({
    type: 'control_response', response: { subtype: 'success', request_id,
      response: request.subtype === 'initialize' ? { account: turn.account } : {} }
  }));
  if (type !== 'user') return;
  if (turn.window) console.log(JSON.stringify({
    type: 'rate_limit_event', uuid: '60000000-0000-4000-8000-000000000006',
    session_id: '${sessionId}',
    rate_limit_info: { status: 'allowed', resetsAt: 4102488000, ...turn.window }
  }));
  console.log(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, session_id: '${sessionId}',
    result: 'Done.', permission_denials: [], modelUsage: {}
  }));
  process.stdin.destroy();
});
`,
            { mode: 0o755 },
          );
          yield* Effect.gen(function* () {
            const session = yield* TestSession.open(undefined, {
              persistent: true,
            });
            const resources = memoryWorkflow.tools?.find(
              ({ definition }) => definition.name === 'resources',
            );
            assert(resources);
            // One turn, then what `resources` says of the agent's account.
            const afterTurn = Effect.fnUntraced(function* () {
              const run = yield* session.start({
                externalAgent: 'claude_code',
                system: '',
                model: 'anthropic/claude-sonnet-5-5',
                instruction: 'Fix the proof.',
              });
              expect(yield* run.result).toMatchObject({ outcome: 'completed' });
              const answer = yield* callTool(resources, {}).pipe(
                Effect.provide(
                  nativeToolTestLayer({
                    roots: session.roots,
                    run: {
                      runId: run.runId,
                      session: yield* sessionHandleOf(session),
                    },
                  }),
                ),
              );
              assert(answer.status === 'executed');
              assert(answer.output !== undefined);
              const line = answer.output
                .split('\n')
                .find((text) => text.startsWith('- claude_code: '));
              assert(line !== undefined);
              return line;
            });

            signedIn('a', { rateLimitType: 'five_hour', utilization: 0.42 });
            // Noon UTC on the first of January is in 2100 in every zone.
            expect(yield* afterTurn()).toContain(
              '- claude_code: five_hour 58% left, resets 2100-',
            );

            signedIn('a', { rateLimitType: 'seven_day', utilization: 0.2 });
            const both = yield* afterTurn();
            expect(both).toContain('five_hour 58% left');
            expect(both).toContain('seven_day 80% left');

            signedIn('b', { rateLimitType: 'seven_day', utilization: 0.1 });
            const switched = yield* afterTurn();
            expect(switched).toContain('seven_day 90% left');
            expect(switched).not.toContain('five_hour');

            signedIn('c');
            expect(yield* afterTurn()).toBe(
              '- claude_code: Claude Code names a plan window during a turn billed to a claude.ai plan, and has named none that still holds for the account its latest turn was signed in to.',
            );
          }).pipe(
            Effect.scoped,
            Effect.provide(SessionGraph.with({ plugins: [claudeAt(binary)] })),
          );
        }),
    );
  },
);
