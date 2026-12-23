/**
 * The stderr status line of `texra run`. It reads the session view and derives nothing the session view already
 * states; the renderer keeps only its own output state (what it last wrote).
 * The plain-text workflow lines are `scriptPlainOutput.ts`.
 */
import path from 'node:path';

import { Effect, Number as Num, Schedule, type Scope, Stream } from 'effect';
import stringWidth from 'string-width';

// Local imports - session and terminal progress
import { activeAgents } from './sessionProgressSubscription';

import {
  runViewOf,
  DETAIL_SEPARATOR,
  type SessionListing,
  type RunView,
  type RunId,
  outcomeOf,
  turnStartedAt,
  collapseWhitespace,
  formatClippedList,
  formatCompactDuration,
  formatResultCount,
  pluralize,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import {
  formatLoopPositionLabel,
  runStatus,
  runStatusLabel,
} from '@ui/copy/runStatus';
import { retryAttemptText } from '@ui/copy/modelRetry';

import {
  safeTerminalText,
  truncateSummaryToWidth,
} from '../terminal/terminalText';
import {
  getStderrColumns,
  writeRawStderr,
  writeTextStderr,
} from '../platform/logSinks';
import { scriptPlainOutput } from './scriptPlainOutput';
import { isQuiet, type CliContext } from '../platform/cliContext';
import type { Session } from '@texra-ai/worldline';

const CLEAR_LINE = '\r\x1b[2K';
const ACTIVE_CHILD_DESCRIPTION_MAX_LENGTH = 48;

/** The least time between two paints that nothing forces. */
const MIN_PAINT_INTERVAL_MS = 100;
/** How often the live line's elapsed clock is repainted. */
const HEARTBEAT_INTERVAL_MS = 1000;

export function createRunProgressRenderer(
  context: CliContext,
): RunProgressRenderer | undefined {
  return !isQuiet(context) && context.outputFormat !== 'ndjson'
    ? new RunProgressRenderer(context)
    : undefined;
}

class RunProgressRenderer {
  private readonly plain: boolean;
  private readonly ansi: boolean;
  private readonly stderrIsTty: boolean;
  private lastRenderAt = 0;
  private lastLine = '';
  private liveLine = false;
  /** The elapsed clock stops while another message owns the terminal. */
  private clock = false;

  constructor(context: CliContext) {
    this.plain = context.outputFormat === 'text';
    this.ansi = context.stderrColorEnabled;
    this.stderrIsTty = context.stderrIsTty;
  }

  /** Follow the session's view until the scope closes, describing `runId`. */
  attach(
    session: Pick<Session, 'view'>,
    runId: RunId,
  ): Effect.Effect<void, never, Scope.Scope> {
    return Effect.gen({ self: this }, function* () {
      let previous: SessionListing | undefined;
      // The status last painted: an outcome, or where the run stands.
      let painted: string | undefined;
      const scripts = this.plain
        ? yield* scriptPlainOutput(session, runId, (line) => {
            this.preserve();
            writeTextStderr(line);
          })
        : undefined;
      if (this.ansi)
        yield* Effect.forkChild(
          Effect.sync(() => {
            if (!this.clock || !previous) return;
            const root = runViewOf(previous, runId);
            if (root) this.render(previous, root, true);
          }).pipe(Effect.schedule(Schedule.spaced(HEARTBEAT_INTERVAL_MS))),
        );

      const paint = (view: SessionListing) => {
        if (view === previous) return;
        const before = previous;
        previous = view;
        const root = runViewOf(view, runId);
        this.clock = root !== undefined && root.standing.kind !== 'ended';
        if (root) {
          const status = outcomeOf(root) ?? root.standing.kind;
          const changed = status !== 'created' && status !== painted;
          if (changed) painted = status;
          // The final status lasts until a new activation.
          if (changed || runViewOf(before, runId)?.standing.kind !== 'ended')
            this.render(view, root, changed || root.standing.kind === 'ended');
        }
      };
      if (scripts) {
        yield* Stream.runForEach(session.view.changes, (snapshot) => {
          paint(snapshot.listing);
          return scripts(snapshot);
        });
      } else {
        yield* Stream.runForEach(session.view.listings, (view) =>
          Effect.sync(() => paint(view)),
        );
      }
    }).pipe(
      Effect.scoped,
      Effect.forkScoped({ startImmediately: true }),
      Effect.asVoid,
    );
  }

  clear(): void {
    this.clock = false;
    if (this.ansi && this.liveLine) {
      writeRawStderr(CLEAR_LINE);
      this.liveLine = false;
    }
  }

  preserve(): void {
    this.clock = false;
    if (this.ansi && this.liveLine) {
      writeRawStderr('\n');
      this.liveLine = false;
    }
  }

  /** The terminal's width, when stderr is one that reports it. */
  private getColumns(): number | undefined {
    const columns = getStderrColumns();
    return this.stderrIsTty && columns != null && columns > 0
      ? columns
      : undefined;
  }

  private render(view: SessionListing, root: RunView, force: boolean): void {
    const now = Date.now();
    if (!force && now - this.lastRenderAt < MIN_PAINT_INTERVAL_MS) return;
    const { line, state } = this.formatLine(view, root, now);
    if (this.ansi) {
      // The live line stays on one row: `CLEAR_LINE` erases only the row the
      // cursor is on, so a line that wrapped would leave its first row
      // behind at every repaint. One column is kept free, since a terminal
      // wraps a row filled to its last column.
      const columns = this.getColumns();
      const fitted =
        columns == null ? line : truncateSummaryToWidth(line, columns - 1);
      if (fitted === this.lastLine) return;
      writeRawStderr(`${CLEAR_LINE}${fitted}`);
      this.liveLine = true;
      this.lastLine = fitted;
    } else {
      // Off a TTY every line is permanent, so one is written per change of
      // state; the elapsed clock alone ticking over is not a change, and a
      // task between turns with nothing below it running is doing nothing.
      const idle =
        root.standing.kind === 'waiting' &&
        root.approval === 'none' &&
        activeAgents(view, root.id).count === 0;
      if (state === this.lastLine || idle) return;
      writeRawStderr(`${line}\n`);
      this.lastLine = state;
    }
    this.lastRenderAt = now;
  }

  /** The status line, and the same line without its elapsed clock. */
  private formatLine(
    view: SessionListing,
    root: RunView,
    now: number,
  ): {
    readonly line: string;
    readonly state: string;
  } {
    // The agent as the cards name it (`runIdentityName`): a program
    // launch's `source:name` key reads as its name.
    const agentName = root.identity.kind === 'agent' ? root.label : undefined;
    const parts: string[] = [];
    // A run whose loop has not started a turn yet carries none.
    const turnLabel = formatLoopPositionLabel(root.turn);
    if (turnLabel !== undefined) parts.push(`[${turnLabel}]`);
    const subject = [agentName, formatInputLabel(root.inputFiles)]
      .filter(Boolean)
      .join(' ');
    const phase = livePhaseText(root);
    parts.push(subject || phase || runStatusLabel('running'));
    if (subject && phase && phase !== runStatusLabel('running'))
      parts.push(phase);
    // The turn's clock, while the view says one runs; a run between turns
    // or waiting on a person shows none.
    const startedAt = turnStartedAt(root);
    const elapsed =
      startedAt === null ? undefined : formatCompactDuration(now - startedAt);
    const { count, first } =
      root.standing.kind !== 'ended' && root.childIds.length
        ? activeAgents(view, root.id)
        : { count: 0, first: undefined };
    if (first) {
      const name = `${pluralize(count, 'agent')}: ${first.label}`;
      const suffix = count > 1 ? ` +${count - 1}` : '';
      const columns = this.descriptionColumnBudget(
        parts,
        name + suffix,
        elapsed,
      );
      const description =
        first.description && columns > 0
          ? truncateSummaryToWidth(safeTerminalText(first.description), columns)
          : '';
      parts.push(
        description
          ? `${name}${DETAIL_SEPARATOR}${description}${suffix}`
          : name + suffix,
      );
    } else if (root.toolCalls > 0) {
      parts.push(formatResultCount(root.toolCalls, 'tool call'));
    }
    const state = joinFacts(parts);
    return { line: joinFacts([state, elapsed]), state };
  }

  private descriptionColumnBudget(
    fixedParts: readonly string[],
    nameOnlySubagents: string,
    elapsed: string | undefined,
  ): number {
    const columns = this.getColumns();
    if (!this.ansi || columns == null) {
      return ACTIVE_CHILD_DESCRIPTION_MAX_LENGTH;
    }
    const lineWithoutDescription = joinFacts([
      ...fixedParts,
      nameOnlySubagents,
      elapsed,
    ]);
    return Num.clamp(
      columns -
        stringWidth(lineWithoutDescription) -
        stringWidth(DETAIL_SEPARATOR),
      { minimum: 0, maximum: ACTIVE_CHILD_DESCRIPTION_MAX_LENGTH },
    );
  }
}

/** The session view's label for every state but a running run,
 *  whose live task is its description once the AI one-liner has arrived. */
function livePhaseText(root: RunView): string | undefined {
  if (root.standing.kind === 'created') return undefined;
  if (root.retrying !== null)
    return safeTerminalText(`Retrying ${retryAttemptText(root.retrying)}`);
  if (root.standing.kind === 'running') {
    // A description is a model's or a person's text: a line break or a
    // control sequence in it would move the cursor off the status row.
    const description = collapseWhitespace(
      safeTerminalText(root.description ?? ''),
    );
    return description || runStatus(root).word;
  }
  return runStatus(root).word;
}

function formatInputLabel(files: readonly string[]): string | undefined {
  if (files.length === 0) return undefined;
  return formatClippedList(
    files.map((file) => path.basename(file)),
    1,
  );
}
