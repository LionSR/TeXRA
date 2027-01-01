// Third-party imports
import { Effect, HashMap, Iterable, Stream, type Scope } from 'effect';
import * as vscode from 'vscode';

// Local imports - session view
import {
  isEmptyUsage,
  formatCount,
  sessionActivity,
  heldRuns,
  isLive,
  sumUsageStats,
  type RunId,
  type SessionTitleState,
  type SessionListing,
  type TokenUsageStats,
} from '@texra-ai/worldline/schemas';
import { usageCostLabel } from '@ui/copy/modelAccess';
import { visibleTokenStats } from '@ui/copy/tokenUsage';
import { runStatusLabel, sectionCountLabel } from '@ui/copy/runStatus';
import type { Session } from '@texra-ai/worldline';

/** What the task pill paints from one session view. */
interface TaskStatus {
  /** The session's activity (`sessionActivity`, the reading every host's
   *  title shares), so a request waiting on the user keeps the pill shown. */
  readonly activity: SessionTitleState;
  /** The session's running count (`rollup.running`): the count the
   *  desktop rail shows. A run idle between turns is not running. */
  readonly working: number;
  /** The spend of every run tree still in flight: a root counts, with all
   *  its runs, finished children included, while any run in its tree is
   *  live (`isLive`, the reading the working count takes), so a
   *  conversation idle between turns adds nothing. A child's spend is on
   *  its root's `treeUsage`. */
  readonly usage: TokenUsageStats;
}

function taskStatus(view: SessionListing): TaskStatus {
  const liveRoots = new Set<RunId>();
  for (const run of heldRuns(view)) if (isLive(run)) liveRoots.add(run.rootId);
  return {
    activity: sessionActivity(view),
    working: view.rollup.running,
    usage: sumUsageStats(
      Iterable.map(
        liveRoots,
        (id) => HashMap.getUnsafe(view.runs, id).treeUsage,
      ),
    ),
  };
}

function paint(
  item: vscode.StatusBarItem,
  { activity, working, usage }: TaskStatus,
): void {
  if (isEmptyUsage(usage)) {
    item.tooltip = 'Click to show TeXRA tasks';
  } else {
    const tip = new vscode.MarkdownString(
      [
        '| TeXRA usage | |',
        '| --- | ---: |',
        `| Cost | ${usageCostLabel(usage)} |`,
        ...visibleTokenStats(usage).map(
          ({ label, value }) => `| ${label} | ${formatCount(value)} |`,
        ),
        '',
        '*Click to show TeXRA tasks*',
      ].join('\n'),
    );
    tip.isTrusted = false;
    item.tooltip = tip;
  }
  const waiting = activity === 'question';
  if (!waiting && working === 0) {
    // Nothing running: no pill. The setup pill covers the first run.
    item.hide();
    return;
  }
  // Worded as the run list and the desktop rail word the same counts.
  const label = waiting
    ? runStatusLabel('waitingOnUser')
    : sectionCountLabel('running', String(working));
  item.text = `${waiting ? '$(bell-dot)' : '$(loading~spin)'} TeXRA: ${label}`;
  item.accessibilityInformation = {
    label: `TeXRA tasks, ${label.toLowerCase()}`,
  };
  item.show();
}

/**
 * The task pill: the session's activity, its working-run count, and the
 * spend of the run trees in flight, painted for as long as the caller's
 * scope lasts (activation's, in the extension). The item itself is owned by
 * `context.subscriptions`, like the setup pill.
 *
 * The first activity snapshot paints the item. A holder can leave without
 * writing a row. Later snapshots repaint only when the status changes.
 */
export const taskStatusBar = Effect.fn('taskStatusBar')(function* (
  context: vscode.ExtensionContext,
  session: Pick<Session, 'view'>,
): Effect.fn.Return<void, never, Scope.Scope> {
  const item = vscode.window.createStatusBarItem(
    'texra.taskStatus',
    vscode.StatusBarAlignment.Left,
  );
  item.name = 'TeXRA Tasks';
  item.command = 'texra.showProgressView';
  context.subscriptions.push(item);
  yield* Effect.forkScoped(
    session.view.activity.pipe(
      Stream.map(({ listing }) => taskStatus(listing)),
      Stream.changes,
      Stream.runForEach((status) => Effect.sync(() => paint(item, status))),
    ),
    { startImmediately: true },
  );
});
