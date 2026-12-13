/**
 * The plain-text script progress of `texra run`: what the session view's script stages
 * say, printed as their lines change. It reads `LocalSession.view` and
 * derives nothing the session view already states; it keeps only what it last
 * printed.
 */
import { Effect, Scope, ScopedRef, Stream } from 'effect';

import {
  type RunId,
  collapseWhitespace,
  descendantRuns,
  type RunView,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import { scriptStages } from '@texra-ai/worldline/transcript';
import { STATUS_DIAMOND } from '@cli/tui/ui/glyphs';
import { safeTerminalText } from '../terminal/terminalText';
import { runStatus } from '@ui/copy/runStatus';
import { scriptCallLine, scriptStageSummary } from '@ui/copy/scriptStage';

import type { LocalSession } from '@texra-ai/worldline';

/** The plain script output also subscribes the transcripts it prints,
 *  since transcript rows load only for subscribed aggregates. */
type ScriptPlainSession = Pick<LocalSession, 'view'>;

interface ScriptPlainOutputOptions {
  /** The launched run: the output prints the script runs under it. */
  readonly runId: RunId;
  readonly writeLine: (line: string) => void;
}

/** The lines a run's script stages say (`scriptStages`): each section's
 *  heading and each call's line, keyed by the stage, section and call, and a
 *  background script run's outcome. */
function scriptPlainLines(
  run: RunView,
  view: SessionView,
): ReadonlyMap<string, string> {
  const lines = new Map<string, string>();
  for (const stage of scriptStages(run, view)) {
    for (const call of stage.calls) {
      if (call.section !== null)
        lines.set(
          `${stage.id}:section:${call.section}`,
          `${STATUS_DIAMOND} ${call.section}`,
        );
      lines.set(call.id, scriptCallLine(call));
    }
    // The stage's totals once it has ended, its discarded attempts
    // included, in the summary every host's stage header shows.
    const summary = stage.outcome === null ? '' : scriptStageSummary(stage);
    if (summary !== '')
      lines.set(`${stage.id}:total`, `Script total: ${summary}`);
  }
  if (run.outcome !== null && run.identity.kind === 'script')
    lines.set('outcome', `${runStatus(run).word}: ${run.identity.title}`);
  return lines;
}

/**
 * The plain-text script progress of `texra run` (text output): what the
 * script stages of the launched run and the background script runs under it
 * say, printed as they change between consecutive view levels.
 * A line prints when its entry is new or reads differently than at the
 * previous level; nothing here reduces, gates, or relabels.
 */
export const attachScriptPlainOutput = Effect.fn('attachScriptPlainOutput')(
  function* (
    session: ScriptPlainSession,
    options: ScriptPlainOutputOptions,
  ): Effect.fn.Return<void, never, Scope.Scope> {
    const previous = new Map<RunId, ReadonlyMap<string, string>>();
    let subscribed = '';
    let rootRunId: RunId | undefined;
    const printRun = (run: RunView, view: SessionView): void => {
      const before = previous.get(run.id);
      const lines = scriptPlainLines(run, view);
      previous.set(run.id, lines);
      for (const [id, line] of lines) {
        // A section, a call's label and a script's title are a script's own
        // text: each prints as one line, without its control sequences.
        if (before?.get(id) !== line)
          options.writeLine(collapseWhitespace(safeTerminalText(line)));
      }
    };
    /** Holds the current subscription's interest; released with this scope. */
    const interest = yield* ScopedRef.make<void>(() => undefined);
    yield* Effect.forkScoped(
      Stream.runForEach(
        session.view.changes,
        Effect.fnUntraced(function* (view) {
          for (const runId of [...previous.keys()]) {
            if (!view.runs.has(runId)) previous.delete(runId);
          }
          // The view also holds every earlier run loaded from the
          // transcript summary; only the launched run's own subtree is this
          // run's output.
          if (view.runs.has(options.runId)) rootRunId ??= options.runId;
          const root = rootRunId;
          const rootedIds =
            root === undefined
              ? undefined
              : new Set(descendantRuns(view, root, { includeRoot: true }));
          // The runs a script can run in: the launched run itself and the
          // background script runs under it.
          const scriptRuns =
            rootedIds === undefined
              ? []
              : [...view.runs.values()].filter(
                  (run) =>
                    rootedIds.has(run.id) &&
                    (run.identity.kind === 'script' || run.id === root),
                );
          const key = scriptRuns.map((run) => run.id).join('\0');
          if (key !== subscribed) {
            subscribed = key;
            // ScopedRef.set holds the new set before it lets the old one go,
            // so no run printed in both leaves the session view in between.
            yield* ScopedRef.set(
              interest,
              session.view.subscribe(
                scriptRuns.map((run) => ({
                  id: run.id,
                  fromSeq: 0,
                })),
              ),
            );
          }
          for (const run of scriptRuns) printRun(run, view);
        }),
      ),
      { startImmediately: true },
    );
  },
);
