/**
 * Canonical user-facing vocabulary for a task and the work nested under it.
 *
 * | Concept | Term | Never say |
 * | --- | --- | --- |
 * | What the user started | task | run, session |
 * | An agent a task started | agent | subagent, child run |
 * | A background command or script a task started | command, script | agent, background task |
 * | The internal run-tree relationship | child run — code only | in any UI string |
 *
 * The CLI's Tab list of those rows is the **agent list**: Tab opens it,
 * Enter focuses an agent, Esc returns to the prompt.
 *
 * Hosts import these strings instead of paraphrasing run-tree or agent list
 * vocabulary. Wire identifiers (`childRunId`, `parentId`, …) stay
 * internal and never reach the screen; a raw run id appears only in
 * "Copy diagnostics" output, which is for bug reports.
 */

// Third-party imports
import { Record } from 'effect';

// Local imports
import type { RunOutcome, RunView } from '@texra-ai/worldline/schemas';
import {
  formatResultCount,
  joinFacts,
  NESTED_NOUNS,
  runNoun,
} from '@texra-ai/worldline/schemas';
import { runStatusLabel, sectionCountLabel } from '@ui/copy/runStatus';

/** The name an agent goes by, for a line that leads with what it was asked;
 *  undefined where the title is that name already. */
export const agentNameBeside = (run: RunView): string | undefined =>
  run.identity.kind === 'agent' && run.label !== run.title
    ? run.label
    : undefined;

/** The agents a task started. */
export const NESTED_AGENT = Object.freeze({
  /** The CLI status bar's narrow suffix for agents still working: "2 live". */
  compactLiveSuffix: 'live',
  /** Expand-toggle aria when only a script's calls are below: the counts
   *  leave those to the script. */
  expandAction: 'Expand agents',
  /** Expand-toggle aria when the tree is open. */
  collapseAction: 'Collapse agents',
} as const);

type Dispatched = RunView['rollup']['dispatched'];
type NestedKinds = Dispatched['kinds'];

/** The CLI status bar's narrow count suffix for each kind: "3 agt". */
const COMPACT_COUNT_SUFFIX = {
  agent: 'agt',
  process: 'cmd',
  script: 'scr',
} as const satisfies Record<keyof NestedKinds, string>;

/** What a task started, each kind counted by its own noun and none called
 *  an agent that is not one: "2 agents, 1 command". */
export const nestedCountsLabel = (kinds: NestedKinds): string =>
  Record.toEntries(NESTED_NOUNS)
    .flatMap(([kind, noun]) =>
      kinds[kind] > 0 ? [formatResultCount(kinds[kind], noun)] : [],
    )
    .join(', ');

/** The same counts for the CLI status bar's narrow form: "2 agt 1 cmd". */
export const nestedCountsCompact = (kinds: NestedKinds): string =>
  Record.toEntries(COMPACT_COUNT_SUFFIX)
    .flatMap(([kind, suffix]) =>
      kinds[kind] > 0 ? [`${kinds[kind]} ${suffix}`] : [],
    )
    .join(' ');

/** What a collapsed parent started, in words: "2 agents, 1 command ·
 *  1 running". */
export function nestedRollupLabel({ kinds, running }: Dispatched): string {
  return joinFacts([
    nestedCountsLabel(kinds),
    running > 0 && sectionCountLabel('running', String(running)),
  ]);
}

/** The order the dispatch card counts finished runs in. */
const DISPATCH_OUTCOMES = [
  'completed',
  'failed',
  'cancelled',
] as const satisfies readonly RunOutcome[];

/** The dispatch card's summary: what a task started, how many still run,
 *  and how the finished ones ended ("2 agents · 1 running · 1 completed").
 *  The counts include history. */
export function dispatchSummary(dispatched: Dispatched): string {
  return joinFacts([
    nestedRollupLabel(dispatched),
    ...DISPATCH_OUTCOMES.map(
      (outcome) =>
        dispatched.outcomes[outcome] > 0 &&
        `${dispatched.outcomes[outcome]} ${runStatusLabel(outcome).toLowerCase()}`,
    ),
  ]);
}

/**
 * CLI agent-list navigation. The list shows the task and the agents it
 * started.
 */
export const AGENT_LIST = Object.freeze({
  /** Status-bar Tab action: `Tab agents`. */
  openAction: 'agents',
  /** Help / prose for the same Tab binding. */
  openHelp: 'lists open tasks and their agents',
  /**
   * Input-bar placeholder while the list owns keys. Esc here only returns
   * typing to this view — it does not walk to the parent.
   */
  choosing: 'Tasks and agents. Enter opens one; Esc returns to typing.',
  /** Status-bar Esc action on an agent, which leads to its parent, or on
   *  another task, which leads back to the chat's own. */
  leaveAction: 'back',
} as const);

/** Where a task is driven while this view can only show it: the task
 *  list's row and the conversation's closing line both say it. */
export const TASK_OPEN_ELSEWHERE = 'open in another TeXRA window or terminal';

/** The same, as a fact beside a task the terminal shows but cannot drive:
 *  the status bar's location and the attached task's title line. */
export const TASK_VIEW_ONLY = `view only, ${TASK_OPEN_ELSEWHERE}`;

/** The mark a terminal task list puts before a task the TeXRA service has
 *  open, and the legend that explains it: `texra tasks list` and `/tasks`. */
export const SERVICE_TASK_MARK = Object.freeze({
  mark: '*',
  legend: '* = open in the TeXRA service',
});

/** The task-level actions every host names the same way. */
export const TASK_ACTIONS = Object.freeze({
  /** The header and row menus' destructive item, named for what it
   *  deletes: "Delete task", "Delete agent". */
  delete: (run: Pick<RunView, 'parentId' | 'identity'>) =>
    `Delete ${runNoun(run)}`,
  /** The header's button that stops the task on screen. */
  stop: 'Stop',
  /** A row's button, which names the run it stops: "Stop Draft review". */
  stopNamed: (title: string) => `Stop ${title}`,
  /** A script call's menu item for the agent the call started, and the
   *  terminal script popup's `s` key. */
  stopAgent: 'Stop this agent',
  /** The header menu's clipboard item: the task's facts for a bug report. */
  copyDiagnostics: 'Copy diagnostics',
  /** A new task holding this conversation: the ended line and the header
   *  menu (the TUI's `/fork`). */
  fork: 'Fork',
  /** The same, cut before one of the user's messages, which returns to the
   *  new task's composer. */
  forkFromHere: 'Fork from here',
  /** A forked task's header line and its empty transcript's first line. */
  forkedFrom: (title: string) => `Forked from ${title}`,
  /** The same for a source the view may no longer hold. */
  forkedFromRun: (source: Pick<RunView, 'title'> | undefined) =>
    `Forked from ${source ? source.title : 'a deleted task'}`,
  /** The source's header menu item for each of its forks. */
  openFork: (title: string) => `Open fork: ${title}`,
  /** The header and run-row menus' title item (the TUI's `/rename`). */
  rename: 'Rename…',
  /** The header menu's folder item. */
  openFolder: 'Open task folder',
  /** The header's breadcrumb of the tasks above an agent. */
  ancestors: 'Started by',
  /** The CLI's exit line before the `texra resume …` command. */
  resumeHint: 'Resume this task with:',
} as const);

/** A task list with nothing in it, in every host: its heading, and what
 *  fills it. A host that starts tasks by command adds that command. */
const EMPTY_TASK_TITLE = 'No tasks yet';
const EMPTY_TASK_BODY = 'Tasks you start appear here.';
export const EMPTY_TASK_LIST = Object.freeze({
  title: EMPTY_TASK_TITLE,
  body: EMPTY_TASK_BODY,
  /** Both, as one line where there is no heading. */
  line: `${EMPTY_TASK_TITLE}. ${EMPTY_TASK_BODY}`,
});

/** An agent row's one action: open its agent's conversation, the composer
 *  addressed to it, to steer it while it runs or keep talking after. */
export const TALK_TO_AGENT = 'Talk to this agent';
