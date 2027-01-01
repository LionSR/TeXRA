// One Codex invocation can continue a goal for several turns. A completed
// turn's usage must survive the next turn, and its answer must not become
// part of the final reply delivered to the parent.

// Standard library imports
import { writeFileSync } from 'node:fs';

// Third-party imports
import { layer } from '@effect/vitest';
import { Cache, Context, Effect, Schema } from 'effect';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import { assert, expect } from 'vitest';

// Local imports - agent CLI and session
import { RunRegistry } from '@agent/runtime/runRegistry';
import { readRunReport } from '@agent/storage/runOwnership';
import { RunIdSchema } from '@shared/schemas';
import { SessionLog } from '@shared/session/runHistory';
import { noticeOf } from '@shared/session/sessionEvents';
import { CodexThreads } from '@texra/tools/agentCli/agentCliSessionStores';
import { codexCli } from '@texra/tools/agentCli/codex';
import {
  CliBinaries,
  type findCliBinary,
} from '@texra/tools/agentCli/vendorPackages';

// Local imports - fixtures
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { persistentTestSession } from '@test/support/storeFaults';
import { FakeHost } from '@test/support/testKernel';
import { texraHosted } from '@test/support/texraApp';

/** Run the codex tool over a scripted `codex` binary that prints `events`
 *  for an `exec`, and answer its child run's id and the session's log. */
const runScriptedCodex = Effect.fn(function* (events: string) {
  // The SDK drives a real process. Override discovery so even a bundled
  // or globally installed Codex cannot take this call.
  const binary = (yield* FakeHost).path('codex');
  writeFileSync(
    binary,
    `#!/bin/sh
[ "$1" = exec ] || exit 2
cat >/dev/null
cat <<'EOF'
${events}
EOF
`,
    { mode: 0o755 },
  );
  const binaries = yield* Cache.make<
    Parameters<typeof findCliBinary>[0],
    string | undefined
  >({
    capacity: 1,
    lookup: () => Effect.succeed(binary),
  });
  const session = yield* persistentTestSession();
  const parent = yield* publishTestRunStart(session);
  const result = yield* callTool(codexCli.tool, {
    prompt: 'Finish the task.',
  }).pipe(
    Effect.provideService(CliBinaries, binaries),
    Effect.provideService(CodexThreads, () => Effect.undefined),
    Effect.provide(nativeToolTestLayer({ run: { session, runId: parent } })),
  );
  const id = Schema.decodeUnknownSync(RunIdSchema)(
    /Run ID: ([\w-]+)/.exec(JSON.stringify(result))?.[1],
  );
  yield* Context.get(session, RunRegistry).get(id)?.drained ?? Effect.void;
  return { id, session, log: Context.get(session, SessionLog) };
});

layer(texraHosted, { excludeTestServices: true })('codex tool', (it) => {
  // The account whose quota matters is the one the agent's own binary is
  // signed in to: the bundled CLI, which may not be on the search path.
  // A quota is an account's: named as a plan's only when the CLI is signed
  // in to the account that plan bills, never for an account the app does
  // not hold.
  it.effect.skipIf(process.platform === 'win32')(
    "asks the agent's own binary for its account's limits",
    () =>
      Effect.gen(function* () {
        const binary = (yield* FakeHost).path('codex');
        writeFileSync(
          binary,
          `#!/usr/bin/env node
if (process.argv[2] !== 'app-server') process.exit(2);
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id } = JSON.parse(line);
  if (id === 2) console.log(JSON.stringify({ id, result: { rateLimits: {
    primary: { usedPercent: 40, windowDurationMins: 300, resetsAt: 4102488000 }, secondary: null
  } } }));
  if (id === 3) console.log(JSON.stringify({ id, result: { account: { email: 'Person@Example.com' } } }));
});
`,
          { mode: 0o755 },
        );
        const binaries = yield* Cache.make<
          Parameters<typeof findCliBinary>[0],
          string | undefined
        >({ capacity: 1, lookup: () => Effect.succeed(binary) });
        const [agent] = Object.values(codexCli.plugin.externalAgents);
        assert(agent?.quota);
        const quota = agent.quota.pipe(
          Effect.provideService(CliBinaries, binaries),
          Effect.provideService(CodexThreads, () => Effect.undefined),
        );
        const services = nativeToolTestLayer();
        const windows = [
          {
            name: 'primary',
            percentUsed: 40,
            resetAt: 4102488000000,
            windowMinutes: 300,
          },
        ];
        const own = yield* quota.pipe(Effect.provide(services));
        expect(own).toMatchObject({ windows });
        expect(own).not.toHaveProperty('plan');

        // The same answer, once the app's ChatGPT plan bills that account.
        const accounts = yield* SubscriptionAccounts;
        const active = {
          key: 'a',
          email: 'person@example.com',
          signedIn: true,
        };
        const shared = yield* quota.pipe(
          Effect.provideService(SubscriptionAccounts, {
            ...accounts,
            'chatgpt-subscription': {
              // Only the status is read.
              ...accounts['chatgpt-subscription'],
              getStatus: () => Effect.succeed({ accounts: [active], active }),
            },
          }),
          Effect.provide(services),
        );
        expect(shared).toMatchObject({ windows, plan: 'chatgpt-subscription' });
      }),
  );

  it.effect.skipIf(process.platform === 'win32')(
    'reports the last answer and charges each completed turn once',
    () =>
      Effect.gen(function* () {
        const { id, session, log } = yield* runScriptedCodex(
          `{"type":"thread.started","thread_id":"goal-thread"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"Working."}}
{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":2,"output_tokens":4}}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"b","type":"agent_message","text":"Done."}}
{"type":"turn.completed","usage":{"input_tokens":17,"cached_input_tokens":3,"output_tokens":5}}`,
        );
        const report = yield* readRunReport(yield* log.facts(id)).pipe(
          Effect.provide(session),
        );
        expect(report).toContain('<usage input="27" output="9" />');
        expect(report).toContain('<response>Done.</response>');
        expect(yield* log.rows(id, ['usage'])).toMatchObject([
          {
            usage: { inputTokens: 10, outputTokens: 4, cachedInputTokens: 2 },
          },
          {
            usage: { inputTokens: 17, outputTokens: 5, cachedInputTokens: 3 },
          },
        ]);
      }),
  );

  // The SDK throws on a broken line. The first turn still ran, but its
  // answer must not stand in for the one that never finished.
  it.effect.skipIf(process.platform === 'win32')(
    'keeps the completed thread when the next turn breaks the stream',
    () =>
      Effect.gen(function* () {
        const { id, session, log } = yield* runScriptedCodex(
          `{"type":"thread.started","thread_id":"goal-thread"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"Working."}}
{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":4}}
{"type":"turn.started"}
{"type":`,
        );
        const report = yield* readRunReport(yield* log.facts(id)).pipe(
          Effect.provide(session),
        );
        expect(report).toContain('<codex-error ');
        expect(report).toContain('thread-id="goal-thread"');
        expect(report).not.toContain('Working.');
        expect(yield* log.rows(id, ['usage'])).toMatchObject([
          { usage: { inputTokens: 10, outputTokens: 4 } },
        ]);
      }),
  );

  // The transcript listed a patch's files while the run's own record and the
  // notice that refreshes the editor said it changed none.
  it.effect.skipIf(process.platform === 'win32')(
    "records the files of each patch Codex applied as the run's edits",
    () =>
      Effect.gen(function* () {
        const { id, log } = yield* runScriptedCodex(
          `{"type":"thread.started","thread_id":"patch-thread"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"p1","type":"file_change","status":"completed","changes":[{"path":"notes.md","kind":"add"},{"path":"/elsewhere/old.md","kind":"delete"}]}}
{"type":"item.completed","item":{"id":"p2","type":"file_change","status":"failed","changes":[{"path":"refused.md","kind":"update"}]}}
{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}`,
        );
        const notices = (yield* log.rows(id, ['tool.end'])).flatMap(
          (row) => noticeOf(row) ?? [],
        );
        expect(notices).toMatchObject([
          {
            edits: [
              { path: 'notes.md' },
              { path: '/elsewhere/old.md', deleted: true },
            ],
          },
        ]);
        expect(yield* log.workspaceFiles(id)).toEqual([
          '/elsewhere/old.md',
          'notes.md',
        ]);
      }),
  );

  // The items Codex 0.178 added are each recorded: a warning stays a
  // warning, an interrupted call does not read as done, and a tool attempt
  // Codex only started never reads as a success.
  it.effect.skipIf(process.platform === 'win32')(
    'records every item kind Codex names, without claiming unseen success',
    () =>
      Effect.gen(function* () {
        const { id, log } = yield* runScriptedCodex(
          `{"type":"thread.started","thread_id":"items-thread"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"t1","type":"tool_call","tool":"view_image"}}
{"type":"item.started","item":{"id":"t2","type":"tool_call","tool":"local_shell"}}
{"type":"item.completed","item":{"id":"c1","type":"collab_tool_call","tool":"wait","sender_thread_id":"items-thread","receiver_thread_ids":["child"],"prompt":null,"agents_states":{"child":{"status":"interrupted","message":null}},"status":"interrupted"}}
{"type":"item.completed","item":{"id":"f1","type":"function_call_output","name":"lookup"}}
{"type":"item.completed","item":{"id":"h1","type":"hook_prompt"}}
{"type":"item.completed","item":{"id":"s1","type":"sub_agent_activity","kind":"interrupted"}}
{"type":"item.completed","item":{"id":"e1","type":"error","message":"Model downgraded.","severity":"warning"}}
{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"Done."}}
{"type":"turn.completed","usage":{"input_tokens":1,"output_tokens":1}}`,
        );
        const ends = (yield* log.rows(id, ['tool.end'])).flatMap((row) =>
          row.type === 'tool.end'
            ? [[row.log?.toolName, row.log?.summary, row.status]]
            : [],
        );
        expect(ends).toEqual(
          expect.arrayContaining([
            ['codex_tool', 'view_image', 'completed'],
            ['codex_tool', 'local_shell', 'failed'],
            ['codex_agents', 'wait', 'failed'],
          ]),
        );
        const logs = (yield* log.rows(id, ['log'])).flatMap((row) =>
          row.type === 'log' ? [[row.level, row.message]] : [],
        );
        expect(logs).toEqual(
          expect.arrayContaining([
            ['info', 'Codex received the result of lookup'],
            ['info', 'Codex ran a hook prompt'],
            ['warn', 'Codex subagent interrupted'],
            ['warn', 'Model downgraded.'],
          ]),
        );
      }),
  );
});
