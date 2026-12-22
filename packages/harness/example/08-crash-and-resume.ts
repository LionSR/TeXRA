/**
 * Example 08 — A real crash inside a script, and its resume in another
 * process.
 *
 * 1. Spawns itself as a child `node` process over the same workspace. The
 *    child opens a persistent session and starts a run whose script awaits
 *    `Promise.all([self(...), tools.hold()])`: the `self()` child finishes,
 *    `hold` never returns there, so the script is still waiting when its
 *    child's result is committed, which the process reports on stdout.
 * 2. This process kills the child process there with SIGKILL, then opens
 *    the store (a project store is held by one process at a time) and sees
 *    the child run's stored outcome in its own session view.
 * 3. It resumes the run here. The script is not run again: it settles as
 *    outcome unknown, as an interrupted call does in Codex and opencode,
 *    and so does the `hold` call it left running. The finished child stays
 *    as it ended, and nothing launches it again.
 * 4. The model reads that and writes a second script for the round left.
 *    That script imports a plugin's script module whose source this
 *    process changed, and gets the changed one.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

import { HashMap, Effect, Layer, Option, Schema, Stream } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import {
  definePlugin,
  executed,
  defineTool,
} from '@texra-ai/worldline/plugins';
import {
  type RunId,
  RunIdSchema,
  type SessionListing,
} from '@texra-ai/worldline/schemas';

import {
  EXAMPLE_CLIENT,
  makeExampleWorkspace,
  scriptReturnsOf,
  type ScriptedTurn,
} from './_support.ts';

const [mode, existing] = process.argv.slice(2);
const crashing = mode === 'crash';

/** Never returns in the process that is killed; returns at once after. */
const holdTool = defineTool({
  name: 'hold',
  description: 'Wait for the reviewer.',
  schema: Schema.Struct({}),
  execute: () =>
    crashing ? Effect.never : Effect.succeed(executed('released', 'released')),
});
/** The module's source differs between the two processes, as after an
 *  upgrade of the plugin between a crash and its resume. */
const EDITION = crashing ? 'first' : 'second';
const plugins = [
  ...harnessBuiltins,
  definePlugin({
    id: 'hold',
    tools: [holdTool],
    scriptModules: { review: `export const edition = '${EDITION}';` },
  }),
];

const VERDICT = {
  type: 'object',
  properties: { verdict: { type: 'string' } },
  required: ['verdict'],
};
const CODE = `
const { edition } = await import('builtIn:review');
const schema = ${JSON.stringify(VERDICT)};
const [first] = await Promise.all([
  self('Round 1: check the setup.', { schema }),
  tools.hold({}),
]);
const second = await self('Round 2: check the bound.', { schema });
return {
  verdicts: [first.structured.verdict, second.structured.verdict],
  firstRun: first.runId,
  edition,
};`;
/** A script written after the resume: a new step, on the module as it is
 *  registered now. */
const LATER_CODE = `
const { edition } = await import('builtIn:review');
const second = await self('Round 2: check the bound.', {
  schema: ${JSON.stringify(VERDICT)},
});
return { verdict: second.structured.verdict, edition };`;
const submit = (verdict: string, expect: string): ScriptedTurn => ({
  expect,
  toolCalls: [{ name: 'submit_output', input: { verdict } }],
});

// The killed process answers the parent's first turn and the first child;
// this one the parent's second script, its child and the parent's last turn.
const { platform, workspace, requests, route } = await makeExampleWorkspace(
  crashing
    ? [
        {
          expect: 'Review in two rounds.',
          toolCalls: [{ name: 'script', input: { code: CODE } }],
        },
        submit('setup-ok', 'Round 1:'),
      ]
    : [
        {
          expect: 'outcome is unknown',
          toolCalls: [{ name: 'script', input: { code: LATER_CODE } }],
        },
        submit('bound-ok', 'Round 2:'),
        { expect: 'The script returned', text: 'Both rounds passed.' },
      ],
  existing,
);
const layer = Sessions.layer({
  platform,
  plugins,
  client: EXAMPLE_CLIENT,
}).pipe(Layer.provideMerge(route.transport));

const crashProgram = Effect.gen(function* () {
  const session = yield* (yield* Sessions).open(platform.roots, {
    persistent: true,
  });
  const from = session.view.head();
  const run = yield* session.start({
    label: 'reviewer',
    system: 'Review the draft with a script.',
    tools: ['script', 'hold'],
    instruction: 'Review in two rounds.',
    model: route.model,
  });
  process.stdout.write(`started ${run.runId}\n`);
  // The `self()` card closes in the batch that commits its result: the
  // parent kills this process there, while the script still awaits `hold`.
  const selfCards = new Set<string>();
  yield* Stream.runHead(
    Stream.filter(session.view.eventBatches(from), ({ rows }) =>
      rows.some((event) => {
        if (event.type === 'tool.start' && event.toolName === 'self')
          selfCards.add(event.logId);
        return event.type === 'tool.end' && selfCards.has(event.logId);
      }),
    ),
  );
  process.stdout.write('committed\n');
  const end = yield* run.result;
  throw new Error(
    `The run ended where it was to be killed: ${JSON.stringify(end)}`,
  );
}).pipe(Effect.scoped, Effect.provide(layer));

const resumeProgram = Effect.gen(function* () {
  const child = spawn(
    process.execPath,
    [process.argv[1] ?? '', 'crash', workspace],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  const exited = new Promise<NodeJS.Signals | null>((resolve) =>
    child.once('exit', (_code, signal) => resolve(signal)),
  );
  const { runId, signal } = yield* Effect.promise(async () => {
    let runId: RunId | undefined;
    for await (const line of createInterface({ input: child.stdout })) {
      if (line.startsWith('started '))
        runId = Schema.decodeUnknownSync(RunIdSchema)(line.slice(8));
      if (line === 'committed' && runId !== undefined) {
        child.kill('SIGKILL');
        return { runId, signal: await exited };
      }
    }
    throw new Error(
      runId === undefined
        ? 'The crash process exited before it started a run.'
        : 'The crash process exited before its child finished.',
    );
  });
  // The store is free once the killed process is gone: this process holds
  // it from here, and its view reads what the other committed.
  const session = yield* (yield* Sessions).open(platform.roots, {
    persistent: true,
  });
  const childrenOf = (view: SessionListing) =>
    [...HashMap.values(view.runs)].filter((run) => run.parentId === runId);
  const finished = yield* Stream.runHead(
    Stream.filter(session.view.listings, (view) =>
      childrenOf(view).some((run) => run.standing.kind === 'ended'),
    ),
  ).pipe(Effect.timeout('5 seconds'));
  const committed = childrenOf(Option.getOrThrow(finished));
  const [first] = committed;
  if (
    committed.length !== 1 ||
    first?.standing.kind !== 'ended' ||
    first.standing.outcome !== 'completed'
  )
    throw new Error(`expected one finished child, got ${committed.length}`);
  const firstChild = first.id;
  console.log(`[08] child ${firstChild}'s result committed; ${signal} sent`);

  const resumed = yield* session.resume(runId);
  const end = yield* resumed.result;
  const children = [
    ...HashMap.values(session.view.current().listing.runs),
  ].filter((run) => run.parentId === runId);
  const conversation = yield* session.records.readConversation(runId);
  // The first script's result says its outcome is unknown; the second's
  // carries its return.
  const scriptResults = conversation.flatMap((node, index) => {
    const call = conversation[index - 1];
    return node.kind === 'tool-result' &&
      call?.kind === 'tool-call' &&
      call.name === 'script'
      ? [node]
      : [];
  });
  const [later] = scriptReturnsOf(conversation) as [
    { verdict: string; edition: string } | undefined,
  ];
  const cutShort = scriptResults[0];
  if (
    end.outcome !== 'completed' ||
    requests.length !== 3 ||
    children.length !== 2 ||
    !children.some((run) => run.id === firstChild) ||
    scriptResults.length !== 2 ||
    cutShort?.text.includes('outcome is unknown') !== true ||
    later?.verdict !== 'bound-ok' ||
    later.edition !== 'second'
  )
    throw new Error(
      `resume went wrong: ${JSON.stringify({ end, requests: requests.length, children: children.length, scriptResults, later })}`,
    );
  console.log(
    `[08] resumed: outcome=${end.outcome} model turns here=${requests.length} children=${children.length}: the cut-short script settled as outcome unknown, and the first child was not run again`,
  );
  console.log(
    `[08] module builtIn:review: the script written after the resume imported the "${later.edition}" edition`,
  );
}).pipe(Effect.scoped, Effect.provide(layer));

await Effect.runPromise(crashing ? crashProgram : resumeProgram);
