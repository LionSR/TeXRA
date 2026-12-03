/**
 * The stderr status line of `texra run`. It reads the session view and derives nothing the session view already
 * states; the renderer keeps only its own output state (what it last wrote).
 * The plain-text workflow lines are `scriptPlainOutput.ts`.
 */
import path from 'node:path';

import {
  Effect,
  FiberHandle,
  Number as Num,
  Schedule,
  type Scope,
  Stream,
} from 'effect';
import stringWidth from 'string-width';

import {
  DETAIL_SEPARATOR,
  type SessionView,
  type RunView,
  type RunId,
  type RunStanding,
  collapseWhitespace,
  formatClippedList,
  formatCompactDuration,
  pluralize,
  joinFacts,
  isLive,
} from '@texra-ai/worldline/schemas';
import {
  formatLoopPositionLabel,
  runStatus,
  runStatusLabel,
} from '@ui/copy/runStatus';

import {
  safeTerminalText,
  truncateSummaryToWidth,
} from '../terminal/terminalText';
import { getStderrColumns, writeRawStderr } from '../platform/logSinks';
import { isQuiet, type CliContext } from '../platform/cliContext';
import type { Session } from '@texra-ai/worldline';

const CLEAR_LINE = '\r\x1b[2K';
const ACTIVE_CHILD_DESCRIPTION_MAX_LENGTH = 48;

/** What the status line reads of a session: its view, followed level by
 *  level. */
interface RunProgressSession {
  readonly view: Pick<Session['view'], 'changes'>;
}

interface RunProgressRenderer {
  /** Follow the session's view until the scope closes, describing `runId`. */
  attach(
    session: RunProgressSession,
    runId: RunId,
  ): Effect.Effect<void, never, Scope.Scope>;
  clear(): void;
  preserve(): void;
  /** {@link preserve}, held: no paint and no heartbeat until the returned
   *  release is called. A prompt owns the terminal while it is open; a view
   *  level landing meanwhile must not repaint the status line over it. */
  suspend(): () => void;
}

export function shouldRenderRunProgress(
  context: Pick<CliContext, 'outputFormat' | 'minimumLogLevel'>,
): boolean {
  return !isQuiet(context) && context.outputFormat !== 'ndjson';
}

export function createRunProgressRenderer(
  context: CliContext,
): RunProgressRenderer | undefined {
  if (!shouldRenderRunProgress(context)) return undefined;
  return new DefaultRunProgressRenderer({
    colorEnabled: context.stderrColorEnabled,
    getColumns: () => {
      const columns = getStderrColumns();
      return context.stderrIsTty && columns != null && columns > 0
        ? columns
        : undefined;
    },
  });
}
class DefaultRunProgressRenderer implements RunProgressRenderer {
  private readonly write: (text: string) => void = writeRawStderr;
  private readonly nowMs: () => number = Date.now;
  private readonly minIntervalMs = 100;
  private readonly heartbeatIntervalMs = 1000;
  private readonly ansi: boolean;
  private readonly getColumns: () => number | undefined;
  private lastRenderAt = 0;
  private lastLine = '';
  private liveLine = false;
  private view: SessionView | undefined;
  /** The run this line describes. */
  private runId: RunId | undefined;
  /** Where the root stood when the renderer last painted; a repeat is not
   *  a change. */
  private painted: RunStanding | undefined;
  /** The heartbeat's one fiber, in the scope that follows the view. */
  private heartbeat: FiberHandle.FiberHandle<number> | undefined;
  /** Open prompts holding the line ({@link suspend}). */
  private suspended = 0;

  constructor(init: {
    readonly colorEnabled: boolean;
    readonly getColumns: () => number | undefined;
  }) {
    this.ansi = init.colorEnabled;
    this.getColumns = init.getColumns;
  }

  attach(
    session: RunProgressSession,
    runId: RunId,
  ): Effect.Effect<void, never, Scope.Scope> {
    return Effect.suspend(() => {
      this.runId = runId;
      return Effect.addFinalizer(() =>
        Effect.sync(() => {
          this.view = undefined;
        }),
      ).pipe(
        Effect.andThen(
          Effect.forkScoped(
            Effect.scoped(
              Effect.gen({ self: this }, function* () {
                // This stream's scope interrupts and joins the heartbeat
                // when it ends.
                const heartbeat = yield* FiberHandle.make<number>();
                this.heartbeat = heartbeat;
                const beat = Effect.sync(() => this.render(true)).pipe(
                  Effect.schedule(Schedule.spaced(this.heartbeatIntervalMs)),
                );
                yield* Stream.runForEach(
                  session.view.changes,
                  Effect.fnUntraced({ self: this }, function* (view) {
                    this.applyView(view);
                    if (this.rootRunTerminal || this.root() === undefined) {
                      yield* FiberHandle.clear(heartbeat);
                    } else if (this.ansi && this.suspended === 0) {
                      // A start waits a full interval.
                      yield* FiberHandle.run(heartbeat, beat, {
                        onlyIfMissing: true,
                      });
                    }
                  }),
                );
              }),
            ),
            { startImmediately: true },
          ),
        ),
        Effect.asVoid,
      );
    });
  }

  clear(): void {
    this.stopHeartbeat();
    if (this.ansi && this.liveLine) {
      this.write(CLEAR_LINE);
      this.liveLine = false;
    }
  }

  preserve(): void {
    this.stopHeartbeat();
    if (this.ansi && this.liveLine) {
      this.write('\n');
      this.liveLine = false;
    }
  }

  suspend(): () => void {
    this.preserve();
    this.suspended += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.suspended -= 1;
    };
  }

  private root(): RunView | undefined {
    return this.runId ? this.view?.runs.get(this.runId) : undefined;
  }

  private get rootRunTerminal(): boolean {
    return this.root()?.outcome != null;
  }

  private applyView(view: SessionView): void {
    const previous = this.view;
    this.view = view;
    const root = this.root();
    if (!root) return;
    const wasTerminal =
      (previous && this.runId
        ? previous.runs.get(this.runId)?.outcome
        : null) != null;
    const standingChanged =
      (root.position !== 'ready' || root.outcome !== null) &&
      (root.position !== this.painted?.position ||
        root.outcome !== this.painted?.outcome);
    if (standingChanged) this.painted = root;
    // A terminal root freezes the line: the final status is its last paint.
    if (wasTerminal && !standingChanged) return;
    this.render(standingChanged || this.rootRunTerminal);
  }

  private liveChildren(): readonly RunView[] {
    const root = this.root();
    if (!root || this.rootRunTerminal) return [];
    return root.childIds.flatMap((childId) => {
      const child = this.view?.runs.get(childId);
      return child !== undefined && isLive(child) ? [child] : [];
    });
  }

  private render(force = false): void {
    if (this.suspended > 0) return;
    const now = this.nowMs();
    if (!force && now - this.lastRenderAt < this.minIntervalMs) return;
    const { line, state } = this.formatLine(now);
    if (!line) return;
    if (this.ansi) {
      // The live line stays on one row: `CLEAR_LINE` erases only the row the
      // cursor is on, so a line that wrapped would leave its first row
      // behind at every repaint. One column is kept free, since a terminal
      // wraps a row filled to its last column.
      const columns = normalizeTerminalColumns(this.getColumns());
      const fitted =
        columns == null ? line : truncateSummaryToWidth(line, columns - 1);
      if (fitted === this.lastLine) return;
      this.write(`${CLEAR_LINE}${fitted}`);
      this.liveLine = true;
      this.lastLine = fitted;
    } else {
      // Off a TTY every line is permanent, so one is written per change of
      // state; the elapsed clock alone ticking over is not a change.
      if (state === this.lastLine) return;
      this.write(`${line}\n`);
      this.lastLine = state;
    }
    this.lastRenderAt = now;
  }

  /** Stop the heartbeat now: the line it ticks is no longer live. */
  private stopHeartbeat(): void {
    if (this.heartbeat) Effect.runSync(FiberHandle.clear(this.heartbeat));
  }

  /** The status line, and the same line without its elapsed clock. */
  private formatLine(now: number): {
    readonly line: string;
    readonly state: string;
  } {
    const root = this.root();
    if (!root) return { line: '', state: '' };
    // The session view's turn; a run whose loop has not moved yet carries none.
    // The agent as the cards name it (`runIdentityName`): a program
    // launch's `source:name` key reads as its name.
    const agentName = root.identity.kind === 'agent' ? root.label : undefined;
    const parts: string[] = [];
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
    const elapsed =
      root.runStartedAt === null
        ? undefined
        : formatCompactDuration(now - root.runStartedAt);
    const children = this.liveChildren();
    const nameOnlySubagents = formatActiveChildren(children, 0);
    if (nameOnlySubagents) {
      const descriptionColumns = this.descriptionColumnBudget(
        parts,
        nameOnlySubagents,
        elapsed,
      );
      parts.push(
        formatActiveChildren(children, descriptionColumns) ?? nameOnlySubagents,
      );
    }
    if (root.toolCalls > 0 && !nameOnlySubagents) {
      parts.push(`tools: ${root.toolCalls}`);
    }
    const state = joinFacts(parts);
    return { line: joinFacts([state, elapsed]), state };
  }

  private descriptionColumnBudget(
    fixedParts: readonly string[],
    nameOnlySubagents: string,
    elapsed: string | undefined,
  ): number {
    const columns = normalizeTerminalColumns(this.getColumns());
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
  if (root.outcome === null && root.position === 'ready') return undefined;
  if (root.outcome === null && root.position === 'running') {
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

/** The named agent children (a process child has no agent to name). */
function formatActiveChildren(
  children: readonly RunView[],
  descriptionColumns: number,
): string | undefined {
  const agents = children.filter((child) => child.identity.kind === 'agent');
  const first =
    agents.find((child) => child.position === 'running') ?? agents[0];
  if (!first) return undefined;
  const label = pluralize(agents.length, 'agent');
  const suffix = agents.length > 1 ? ` +${agents.length - 1}` : '';
  const description = first.description;
  const safeDescription =
    description && descriptionColumns > 0
      ? truncateSummaryToWidth(
          safeTerminalText(description),
          descriptionColumns,
        )
      : '';
  const task = safeDescription ? `${DETAIL_SEPARATOR}${safeDescription}` : '';
  return `${label}: ${first.label}${task}${suffix}`;
}

function normalizeTerminalColumns(
  columns: number | undefined,
): number | undefined {
  if (columns == null || !Number.isFinite(columns)) return undefined;
  return Math.max(0, Math.floor(columns));
}
