/**
 * `/executions/{id}/output`: a background command's durable
 * `process.output` rows projected into display lines, and the windowed
 * read that serves them.
 */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import {
  LOG_LEVELS,
  MESSAGE_TYPES,
  ToolError,
  type ProcessOutputStream,
  type RunId,
  type SessionRow,
} from '@shared/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { elidedNote } from '@shared/toolUse';
import { BASH_BACKGROUND_LOG_CAP_CHARS } from '@tools/bashDelivery';
import { executed } from '@tools/core/result';
import type { LineRange } from '@tools/formatting';
import { formatCount, formatResultCount } from '@utils/text/stringUtils';
import { describeRunNotice, formatRunStatus } from '../executionFormatters';

/** Lines returned by /executions/{id}/output when no view_range is given. */
const OUTPUT_TAIL_LINES = 200;

/** Hard ceiling on lines a single /output read returns, view_range included. */
const OUTPUT_MAX_LINES = 1_000;

/** Marks a projected line that the command wrote to stderr. */
const OUTPUT_STDERR_PREFIX = 'err: ';

/**
 * Line break in captured terminal output. A bare CR counts: progress bars
 * (curl, pip, docker) redraw with `\r` and no newline, so splitting on LF
 * alone would collapse a whole build's progress into one enormous "line" and
 * hand the caller the entire log however small the requested window was.
 */
const OUTPUT_LINE_BREAK = /\r\n|\r|\n/;

interface ProcessOutputProjection {
  readonly lines: readonly string[];
  readonly chars: number;
}

/**
 * Flatten a background command's run rows into display lines.
 *
 * The command's output is its `process.output` rows, in commit order,
 * concatenated while their stream stays the same, so chunk-split lines are
 * reconstructed without crossing a stream switch. A row marking a capped
 * log's gap (`elided`) and a plain `log` row (the truncation notice) flush
 * any pending fragment and render a line of their own; every other row is
 * run bookkeeping, not command output.
 */
function projectProcessOutput(
  events: readonly SessionRow[],
): ProcessOutputProjection {
  const lines: string[] = [];
  let chars = 0;
  let pendingText = '';
  let pendingStream: ProcessOutputStream | undefined;

  const emitText = (text: string, stderr: boolean): void => {
    // A trailing break terminates the last line rather than opening an empty
    // one; blank lines inside the text still survive the split.
    const normalized = text.replace(/\r\n$|[\r\n]$/, '');
    for (const line of normalized.split(OUTPUT_LINE_BREAK)) {
      lines.push(stderr ? `${OUTPUT_STDERR_PREFIX}${line}` : line);
    }
  };
  const flushPending = (): void => {
    if (pendingText && pendingStream) {
      emitText(pendingText, pendingStream === 'stderr');
    }
    pendingText = '';
    pendingStream = undefined;
  };

  for (const event of events) {
    if (event.type === 'process.output') {
      if (event.elided !== undefined) {
        flushPending();
        lines.push(elidedNote(event.elided));
      }
      if (!event.text) continue;
      chars += event.text.length;
      if (pendingStream && pendingStream !== event.stream) flushPending();
      pendingStream = event.stream;
      pendingText += event.text;
      continue;
    }
    if (event.type !== 'log' || event.level === LOG_LEVELS.DEBUG) continue;
    if ((event.messageType ?? MESSAGE_TYPES.DEFAULT) !== MESSAGE_TYPES.DEFAULT)
      continue;
    const text = event.message;
    if (!text) continue;
    chars += text.length;
    flushPending();
    emitText(
      text,
      event.level === LOG_LEVELS.WARN || event.level === LOG_LEVELS.ERROR,
    );
  }
  flushPending();

  return { lines, chars };
}

/**
 * stdout/stderr of a background command, projected from the output rows
 * its run writes (`backgroundBashTurn` in `tools/bash.ts`).
 *
 * This is the only route readable *while the command runs*: `/report` and
 * `/result` are written at completion, and the completion follow-up carries
 * only a 20-line preview, so without this the middle of a long build log is
 * unreachable even after the run ends. Restricted to process runs —
 * an agent run's rows are a model transcript, which `/conversation` already
 * renders properly.
 */
export const showOutput = Effect.fn('ExecutionsTool.showOutput')(function* (
  runId: RunId,
  viewRange?: LineRange,
) {
  // The run as the log holds it at this call: the current view trails the
  // log, and would not know a command launched a moment ago.
  const run = (yield* (yield* SessionViewAccess).read([runId])).runs.get(runId);
  if (run === undefined) {
    return yield* new ToolError(`Run not found: ${runId}`);
  }
  if (run.identity.kind !== 'process') {
    return executed(
      `/executions/${runId}/output is only available for background commands (bash with run_in_background). ` +
        `Use /executions/${runId}/conversation for an agent run's message history.`,
    );
  }

  // The status is the row read before the transcript: the session has one
  // publisher, so a run the view shows terminal has every output row
  // committed, and the log read after it is complete. A status read after
  // the log could call finished a log that misses the final chunks.
  const { lines, chars } = projectProcessOutput(
    yield* (yield* SessionLog).display(runId),
  );
  // The footer states the same reading as the header, and both come from the
  // session view: "no handle in this process" alone never justifies calling a
  // command finished, and a run whose owner is gone reads as interrupted rather
  // than as one that recorded how it ended.
  const lead =
    run.outcome !== null
      ? 'finished:'
      : (describeRunNotice(run) ??
        `still running: re-read for more output, or use action='wait' on /executions/${runId} to block until it finishes;`);
  const footer = `[${lead} this is the retained log; /executions/${runId}/report has the result summary]`;
  const out: string[] = [
    `Output for ${runId} (process, ${formatRunStatus(run)}): ${formatCount(chars)} retained transcript chars; command-output cap ${formatCount(BASH_BACKGROUND_LOG_CAP_CHARS)} chars, ${formatCount(lines.length)} lines.`,
  ];

  if (lines.length === 0) {
    out.push('', footer);
    return executed(out.join('\n'));
  }
  out.push('Lines are in arrival order; `err:` marks one written to stderr.');

  // Default to the tail, where a live build's news is; a view_range window
  // is clamped so a wide request still can't return an unbounded log.
  const first =
    viewRange?.start ?? Math.max(lines.length - OUTPUT_TAIL_LINES, 0) + 1;
  const requestedLast = Math.min(viewRange?.end ?? lines.length, lines.length);
  const last = Math.min(requestedLast, first + OUTPUT_MAX_LINES - 1);

  if (first > last) {
    out.push(
      `No lines in the requested range; the log has ${formatResultCount(lines.length, 'line')}.`,
      '',
      footer,
    );
    return executed(out.join('\n'));
  }

  let hint = '';
  if (last < requestedLast) {
    hint = ` (capped at ${OUTPUT_MAX_LINES} lines per read; continue from view_range: [${last + 1}, …])`;
  } else if (!viewRange && first > 1) {
    hint = ` (the last ${OUTPUT_TAIL_LINES} by default; use view_range to page earlier ones)`;
  }
  out.push(
    `Showing lines ${first}-${last} of ${lines.length}${hint}.`,
    '',
    lines.slice(first - 1, last).join('\n'),
    '',
    footer,
  );

  return executed(
    out.join('\n'),
    `Read lines ${first}-${last} of /executions/${runId}/output`,
  );
});
