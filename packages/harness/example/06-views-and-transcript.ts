/**
 * Example 06 — Reactive `SessionView`, view queries, and `TranscriptRow` formatting.
 *
 * 1. Writes a `paper.tex` file in the workspace and subscribes to the run's
 *    transcript via `session.view.subscribe`.
 * 2. Runs an agent whose script calls the built-in `read_file` tool on
 *    `paper.tex` (the model is sent `script` alone), and answers from its
 *    contents.
 * 3. Reads `SessionView` with `@texra-ai/worldline/schemas` helpers
 *    (`sessionActivity`, `acceptsFollowUp`) and formats every
 *    `TranscriptRow` with `@texra-ai/worldline/transcript` (`rowHeadline`,
 *    `elideText`).
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { Effect, Layer, Option, Stream } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import {
  runViewOf,
  transcriptOf,
  acceptsFollowUp,
  generateRunId,
  sessionActivity,
} from '@texra-ai/worldline/schemas';
import { elideText, rowHeadline } from '@texra-ai/worldline/transcript';

import { EXAMPLE_CLIENT, makeExampleWorkspace } from './_support.ts';

const { workspace, platform, route } = await makeExampleWorkspace([
  {
    toolCalls: [
      {
        id: 'call_read_1',
        name: 'script',
        input: { code: "return await tools.read_file({ path: 'paper.tex' });" },
      },
    ],
  },
  {
    text: 'The title in paper.tex is "On Monotone Operators".',
  },
]);

await writeFile(
  join(workspace, 'paper.tex'),
  [
    '\\documentclass{article}',
    '\\title{On Monotone Operators}',
    '\\begin{document}',
    '\\maketitle',
    'We study monotone operators in Hilbert spaces.',
    '\\end{document}',
    '',
  ].join('\n'),
  'utf8',
);

const program = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const session = yield* sessions.open(platform.roots);

  const runId = generateRunId();
  yield* session.view.subscribe([runId]);

  const run = yield* session.start({
    runId,
    label: 'reader',
    system: 'Read paper.tex and report its title.',
    tools: ['read_file'],
    instruction: 'What is the title in paper.tex?',
    model: route.model,
  });

  yield* run.result;

  const view = yield* session.view.changes.pipe(
    Stream.filter((snapshot) => snapshot.subscriptions.has(run.runId)),
    Stream.runHead,
    Effect.map(Option.getOrThrow),
  );
  const runView = runViewOf(view.listing, run.runId);
  const transcript = transcriptOf(view, run.runId);
  if (!runView || !transcript)
    throw new Error('Missing run or transcript after the run finished.');

  console.log(
    `[06] activity=${sessionActivity(view.listing)} attention=${view.listing.requests.length} acceptsFollowUp=${acceptsFollowUp(runView)}`,
  );

  for (const row of transcript.rows) {
    const headline = rowHeadline(row) ?? row.kind;
    if (row.kind === 'tool') {
      const sectionKinds = row.model.sections.map((s) => s.kind).join(',');
      console.log(
        `[06] row kind=tool headline="${headline}" status=${row.log.status} sections=[${sectionKinds}]`,
      );
    } else if (row.kind === 'assistant' || row.kind === 'user') {
      const elided = elideText(row.text, { headLines: 1, tailLines: 0 });
      console.log(
        `[06] row kind=${row.kind} headline="${headline}" firstLine="${elided.head[0] ?? ''}"`,
      );
    } else {
      console.log(`[06] row kind=${row.kind} headline="${headline}"`);
    }
  }
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      client: EXAMPLE_CLIENT,
    }).pipe(Layer.provideMerge(route.transport)),
  ),
);

await Effect.runPromise(program);
