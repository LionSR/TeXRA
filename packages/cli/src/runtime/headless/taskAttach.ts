/**
 * `texra tasks attach`: one task, live, from the TeXRA service. The client
 * holds no state of its own: the service's `task.watch` frames feed the
 * same view updater as the webviews, and this
 * prints what that view finishes. Text output is the task's transcript, one
 * finished row at a time, laid out as the chat TUI prints scrollback; NDJSON
 * output is the task's own rows (not its agents') as `progress` records, in
 * the shape `texra run --output-format ndjson` writes.
 *
 * Attaching never steers the task: it ends when the task reaches a terminal
 * outcome or when no service runs it any more, and an interrupt only
 * detaches this client.
 */
import { stripVTControlCharacters } from 'node:util';

import { Effect, Option, Stream } from 'effect';

import {
  type RunOutcome,
  type TranscriptView,
} from '@texra-ai/worldline/schemas';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { isRenderableTranscriptEntry } from '@cli/chat/tui/panes/transcriptEntries';
import type { ProjectRun } from '@texra-ai/worldline';
import type {
  ServiceClient,
  ServiceUnavailable,
} from '@texra/controllers/server/client';
import { watchTask } from '@texra/controllers/server/serviceSession';

import { writeTextStdout } from '../platform/logSinks';
import { writeProgressRow } from './sessionProgressSubscription';

/** How the attached task is printed. */
interface TaskAttachOutput {
  readonly format: 'text' | 'ndjson';
  /** Text layout width. */
  readonly columns: number;
  readonly color: boolean;
}

/**
 * Follow `task` until it ends, printing it as `output` asks. Returns the
 * task's durable outcome, or null when it has none and no service runs it
 * (the process that ran it stopped under it): nothing more can come, so the
 * watch stops there with what the task had printed. The service answers the
 * watch from the project's store, which one process holds at a time, so a
 * run it does not hold is held by nobody.
 */
export const attachTask = Effect.fn('attachTask')(function* (
  client: ServiceClient,
  task: ProjectRun,
  output: TaskAttachOutput,
): Effect.fn.Return<RunOutcome | null, ServiceUnavailable> {
  // Text layout loads Ink and the syntax highlighter. Even an NDJSON
  // attachment can forward events without initializing either.
  const fullTranscriptEntryLayout =
    output.format === 'text'
      ? (yield* Effect.promise(
          () => import('@cli/chat/tui/panes/transcriptEntryLayout'),
        )).fullTranscriptEntryLayout
      : undefined;
  let printed = 0;
  // The row printed last: the next one's top margin collapses against its
  // bottom one, as in the scrollback.
  let above: TranscriptRow | undefined;
  const printRows = (transcript: TranscriptView, end: number): void => {
    if (!fullTranscriptEntryLayout) return;
    while (printed < end) {
      const row = transcript.rows[printed++];
      if (!isRenderableTranscriptEntry(row)) continue;
      const layout = fullTranscriptEntryLayout(row, output.columns, above);
      above = row;
      const text = [
        ...Array.from({ length: layout.marginTopRows }, () => ''),
        ...layout.lines,
        ...Array.from({ length: layout.marginBottomRows }, () => ''),
      ].join('\n');
      writeTextStdout(
        `${output.color ? text : stripVTControlCharacters(text)}\n`,
      );
    }
  };
  const last = yield* watchTask(client, task).pipe(
    Stream.takeUntil(
      ({ run }) => run.outcome !== null || run.holder === 'none',
    ),
    Stream.tap(({ transcript, inputs }) =>
      Effect.sync(() => {
        if (output.format === 'text')
          return printRows(transcript, transcript.finalRows);
        // The listing repeats a run's newest rows. Its history and tail
        // carry each row once.
        if (output.format === 'ndjson')
          for (const input of inputs)
            if (
              input._tag === 'event' &&
              input.read !== 'listing' &&
              input.event.aggregateId === task.runId
            )
              writeProgressRow(input.event);
      }),
    ),
    Stream.runLast,
  );
  return Option.match(last, {
    onNone: () => null,
    onSome: ({ run, transcript }) => {
      // The attachment ends here, even if a future activation resumes
      // an interrupted tool or a partial response.
      printRows(transcript, transcript.rows.length);
      return run.outcome;
    },
  });
});
