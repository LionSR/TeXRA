/**
 * The script stage as every host shows it: the calls a `script` call issued,
 * read from their cards (the tool rows under the script's `script` stage)
 * and, for a `subagent` call, from the child run its card launched
 * (`RunView.launch.card`). One model for the progress view, the terminal
 * popup and a headless run; a host only decides how a row looks.
 *
 * Nothing here is a fact of its own: a status is the card's result as
 * `scriptCallOutcome` reads it, and before a result, a cut by the run's end
 * and whether a child exists;
 * a row's agent, model and files are its input's and its card's;
 * its answer is its card's typed result (`childAnswer`); its duration and
 * cost are its child's rows.
 */
import { Array as Arr, Function, Predicate } from 'effect';
import {
  AGENT_TOOL_NAME,
  PROGRAM_TOOL_NAME,
  scriptCallOutcome,
  SELF_TOOL_NAME,
  type RequestPayload,
  type RunId,
  type RunOutcome,
} from '@shared/schemas';
import {
  acceptsFollowUp,
  type RunView,
  type SessionListing,
  type TranscriptView,
  childRuns,
  requireRun,
} from '@shared/session/sessionView';
import { requestsForRun } from '@shared/session/sessionViewUpdate';
import { compareByNewestCreationTime } from '@shared/runs/runOrdering';
import { modelSelectionLabel } from '@shared/model/modelLabel';
import type { ReadonlyDeep } from '@shared/session/readonlyDeep';
import { asNonEmptyString, asStringArray } from '@shared/toolUse';
import { formatScriptCallFiles } from '@shared/transcript/scriptCall';
import { getBasename } from '@utils/core/pathBasics';
import {
  firstLine,
  formatCompactDuration,
  formatCostUsd,
} from '@utils/text/stringUtils';

import { childAnswer } from './toolRowSections';
import type { ToolRow as AppliedToolRow, TranscriptRow } from './transcriptRow';

/** A child call's plugin agent or program as the card shows it. */
const nameOf = (input: Readonly<Record<string, unknown>>): string | undefined =>
  asNonEmptyString(input.agentName ?? input.name);

/** The calls that run a child, by the child they start: `subagent()` and
 *  `self()` (this agent again) an agent, `program()` a program. */
const CHILD_TOOLS: Readonly<Record<string, 'agent' | 'program'>> = {
  [AGENT_TOOL_NAME]: 'agent',
  [SELF_TOOL_NAME]: 'agent',
  [PROGRAM_TOOL_NAME]: 'program',
};

/** What child run a call by this tool name starts, or undefined for a call
 *  that starts none. Only the harness's own names count: a namespaced
 *  lookalike (`claude:subagent`, an MCP tool) is another tool. */
export const childRunOf = (
  toolName: string,
): 'agent' | 'program' | undefined => {
  const name = toolName.trim().toLowerCase();
  return Object.hasOwn(CHILD_TOOLS, name) ? CHILD_TOOLS[name] : undefined;
};

/** Where one of a script's calls stands, as its row shows it. */
export type ScriptCallStatus =
  | 'queued'
  | 'running'
  | 'interrupted'
  | 'completed'
  | 'reused'
  | 'skipped'
  | 'cancelled'
  | 'failed'
  | 'not run';

/** One call a script issued, as a stage lists it. */
export interface ScriptCallView {
  /** The card's id (`logId`). */
  readonly id: string;
  readonly toolName: string;
  /** The name of the agent a `subagent` call started, before that the call's
   *  own label; any other call's tool and preview. */
  readonly label: string;
  readonly status: ScriptCallStatus;
  readonly section: string | null;
  /** The row's facts in order, as `drafter · retried · a.md · 1m 12s ·
   *  $0.31` reads. */
  readonly facts: readonly string[];
  /** What the row says first: its error, a note, or a run's request. */
  readonly detail?:
    | { readonly kind: 'error'; readonly text: string }
    | { readonly kind: 'notRun' | 'interrupted' }
    | {
        readonly kind: 'request';
        readonly payload: ReadonlyDeep<RequestPayload>;
      };
  /** The child run a `subagent` call launched: the row opens it, and a host
   *  shows the call as a summary of that run. A call with none (any other
   *  tool's, or a `subagent` call that launched nothing: rejected before its
   *  launch, reused, still queued) has only its own card to show. */
  readonly child?: {
    readonly id: RunId;
    readonly createdAt: RunView['createdAt'];
    readonly kind: RunView['identity']['kind'];
  };
  /** The run under the call waiting on the user: Review opens it. */
  readonly askingRunId?: RunId;
  /** An agent row whose agent takes a message here now (`acceptsFollowUp`,
   *  the rule the composer it opens reads): opening it is talking to it
   *  (a host's talk-to-agent action). Any other agent opens read-only. */
  readonly talkable: boolean;
  /** A running call whose child run takes Stop (its `actions`): a host's
   *  stop action on the row, which answers the call `Skipped`. */
  readonly stoppable: boolean;
  /** A finished agent's answer, else what its child last said, cut to its
   *  first line: never the delivery envelope or later paragraphs. */
  readonly summary?: string;
}

/** The calls a script issued under one `section()` title. */
export interface ScriptSectionView {
  /** The guest's `section()` title; null before its first. */
  readonly title: string | null;
  /** The section's calls, in issue order. */
  readonly calls: readonly ScriptCallView[];
}

/** A script's stage: its calls, by section, and what they add up to. */
export interface ScriptStageView {
  /** The stage's id; its calls' cards carry it as their `stageId`. */
  readonly id: string;
  /** The outcome its stage closed with; null while it is open. */
  readonly outcome: RunOutcome | null;
  /** Every call, in issue order. */
  readonly calls: readonly ScriptCallView[];
  readonly sections: readonly ScriptSectionView[];
  /** How many of `calls` run a child, and how many wait on this window. */
  readonly agents: number;
  readonly needsYou: number;
  /** What every child its calls launched has cost so far, their own
   *  agents included (`treeUsage`), discarded attempts included. */
  readonly costUsd: number;
}

/** A tool row as a reader holds it (`Session.view`). */
type ToolRow = ReadonlyDeep<AppliedToolRow>;

// A run can be waiting in a different window. Only the client with
// the request can offer to review it.
function askingRequest(
  view: Pick<SessionListing, 'runs' | 'requests'>,
  run: RunView,
): SessionListing['requests'][number] | undefined {
  if (view.requests.length === 0 || run.approval === 'none') return undefined;
  if (run.approval === 'own') return requestsForRun(view.requests, run.id)[0];
  for (const id of run.childIds) {
    const request = askingRequest(view, requireRun(view, id));
    if (request) return request;
  }
  return undefined;
}

/** The model a call names, as its child's row will read once it starts. */
const modelOf = (input: Record<string, unknown>): string | undefined => {
  const model = asNonEmptyString(input.model);
  return model === undefined ? undefined : modelSelectionLabel(model);
};
const namesOf = (value: unknown): string[] =>
  (asStringArray(value) ?? []).map(getBasename);

// The call's own result decides it once it has one (`scriptCallOutcome`,
// what its run's summary reads too). Before that, the transcript adds what
// it knows of the run and the child: a run whose process died leaves the
// call waiting for Resume, which reissues it; a run's end cuts it short; a
// call that starts a child waits for its turn under the child-run budget
// (or for its script's request) until the child starts.
function statusOf(
  row: ToolRow,
  agent: boolean,
  child: RunView | undefined,
): ScriptCallStatus {
  const outcome = scriptCallOutcome(row.log);
  if (outcome.status === 'completed')
    return outcome.reusedFrom === undefined ? 'completed' : 'reused';
  if (outcome.status !== 'unfinished') return outcome.status;
  if (row.model.status === 'interrupted') return 'interrupted';
  const started = !agent || child !== undefined;
  if (row.cutByRunEnd === true) return started ? 'cancelled' : 'not run';
  return started ? 'running' : 'queued';
}

function callView(
  row: ToolRow,
  child: RunView | undefined,
  view: Pick<SessionListing, 'runs' | 'requests'>,
): ScriptCallView {
  const toolName = row.log.toolName.trim();
  const agent = childRunOf(toolName) !== undefined;
  const input = Predicate.isObject(row.log.input) ? row.log.input : {};
  const status = statusOf(row, agent, child);
  const request = child === undefined ? undefined : askingRequest(view, child);
  // What the call took and cost, once it and its child have ended: the
  // child's own live view carries the running figures.
  const ended =
    status !== 'running' &&
    status !== 'queued' &&
    child?.standing.kind === 'ended'
      ? child
      : undefined;
  // The agent's own name once it has started, which the call may not hold.
  const label = agent
    ? (child?.label ??
      asNonEmptyString(input.label) ??
      nameOf(input) ??
      toolName)
    : [row.model.headerLabel, row.model.headerPreview]
        .filter((part) => part.length > 0)
        .join(' ');
  const type = agent ? nameOf(input) : undefined;
  const facts = [
    type === label ? undefined : type,
    agent ? (child ? child.modelLabel : modelOf(input)) : undefined,
    agent
      ? formatScriptCallFiles({
          input: namesOf(input.inputFiles),
          context: namesOf(input.contextFiles),
          media: namesOf(input.mediaFiles),
        })
      : undefined,
    ended !== undefined
      ? formatCompactDuration(ended.lastTimestamp - ended.launchedAt)
      : undefined,
    ended !== undefined && ended.treeUsage.cost > 0
      ? formatCostUsd(ended.treeUsage.cost)
      : undefined,
  ].filter(Predicate.isNotNullish);
  let detail: ScriptCallView['detail'];
  if (request !== undefined)
    detail = { kind: 'request', payload: request.payload };
  else if (status === 'failed') {
    // A rejection with a note is the person's instruction, not an error.
    const text = row.model.errorPreview ?? row.model.userInstruction;
    if (text !== undefined) detail = { kind: 'error', text: text.full };
  } else if (status === 'not run') detail = { kind: 'notRun' };
  else if (status === 'interrupted') detail = { kind: 'interrupted' };
  const answer = childAnswer(row.log.result);
  const said =
    agent && (status === 'completed' || status === 'reused')
      ? (answer ?? child?.latestLine)
      : child?.latestLine;
  const summary = said == null ? undefined : firstLine(said);
  return {
    id: row.id,
    toolName,
    label,
    status,
    section: row.section ?? null,
    facts,
    ...(detail !== undefined ? { detail } : {}),
    ...(child !== undefined
      ? {
          child: {
            id: child.id,
            createdAt: child.createdAt,
            kind: child.identity.kind,
          },
        }
      : {}),
    ...(request !== undefined ? { askingRunId: request.runId } : {}),
    talkable:
      agent &&
      request === undefined &&
      child !== undefined &&
      acceptsFollowUp(child),
    stoppable: status === 'running' && child?.actions.includes('stop') === true,
    ...(summary !== undefined && summary.length > 0 ? { summary } : {}),
  };
}

function sectionsOf(calls: readonly ScriptCallView[]): ScriptSectionView[] {
  return [...Map.groupBy(calls, (call) => call.section)].map(
    ([title, members]) => ({ title, calls: members }),
  );
}

/**
 * Whether a row is a script's call: a tool card under a stage. Only the
 * loop's script dispatch puts a card under a stage, so the stages that hold
 * one are a run's script stages.
 */
export function isScriptCall(row: ReadonlyDeep<TranscriptRow>): row is Extract<
  TranscriptRow,
  { kind: 'tool' }
> & {
  readonly stageId: string;
} {
  return row.kind === 'tool' && row.stageId !== undefined;
}

const stageCalls = Function.memoize((rows: TranscriptView['rows']) =>
  Map.groupBy(rows.filter(isScriptCall), (row) => row.stageId),
);

interface Launches {
  readonly cards: Map<string, number[]>;
  readonly stages: Map<string | undefined, RunId[]>;
  readonly initialChildren: WeakMap<SessionListing['runs'], readonly RunView[]>;
}

function append<K, V>(groups: Map<K, V[]>, key: K, item: V): void {
  const group = groups.get(key);
  if (group) group.push(item);
  else groups.set(key, [item]);
}

// Even a replacement with the same id changes its parent's child list,
// so a card's positions stay valid for the life of that list. Only the
// snapshot that built the groups can reuse the children it read. The
// weak key lets them go with that snapshot.
const launches = new WeakMap<readonly RunId[], Launches>();

function launchesOf(
  run: Pick<RunView, 'childIds'>,
  view: Pick<SessionListing, 'runs'>,
): Launches {
  const held = launches.get(run.childIds);
  if (held) return held;
  const children = childRuns(view, run);
  const groups: Launches = {
    cards: new Map(),
    stages: new Map(),
    initialChildren: new WeakMap([[view.runs, children]]),
  };
  for (const [index, { id, launch }] of children.entries()) {
    append(groups.stages, launch?.stageId, id);
    if (launch?.card != null) append(groups.cards, launch.card, index);
  }
  launches.set(run.childIds, groups);
  return groups;
}

/**
 * The children launched under a script stage, in the view's order.
 * An undefined stage selects direct dispatches outside a script.
 */
export function stageChildIds(
  run: RunView,
  view: Pick<SessionListing, 'runs'>,
  stageId: string | undefined,
): readonly RunId[] {
  return run.childIds.length
    ? Object.freeze(launchesOf(run, view).stages.get(stageId) ?? [])
    : [];
}

/**
 * The script stages of a run's transcript, oldest first: one per `script`
 * call that issued a call, its calls in issue order (first appearance) and
 * grouped by section. A windowed view can supply just the stages and rows
 * on screen, with the run's full child list for retries and costs.
 */
export function scriptStages(
  run: Pick<RunView, 'childIds'> & {
    readonly transcript: Pick<TranscriptView, 'stages' | 'rows'>;
  },
  view: Pick<SessionListing, 'runs' | 'requests'>,
): ScriptStageView[] {
  const { stages } = run.transcript;
  if (stages.length === 0) return [];
  const stageRows = stageCalls(run.transcript.rows);
  if (!stageRows.size) return [];
  const grouped = run.childIds.length ? launchesOf(run, view) : undefined;
  const children = grouped?.initialChildren.get(view.runs);
  return stages.flatMap((stage) => {
    const rows = stageRows.get(stage.id);
    if (!rows) return [];
    // Show the newest matching child but count every attempt. Calls are
    // listed in issue order, charges in the view's child order.
    const attempts: RunView[] = [];
    const calls = rows.map((row) => {
      let child: RunView | undefined;
      for (const index of grouped?.cards.get(row.id) ?? []) {
        const attempt =
          children?.[index] ??
          requireRun(view, Arr.getUnsafe(run.childIds, index));
        child ??= attempt;
        attempts.push(attempt);
      }
      return callView(row, child, view);
    });
    const costUsd = attempts
      .sort(compareByNewestCreationTime)
      .reduce((sum, child) => sum + child.treeUsage.cost, 0);
    return [
      {
        id: stage.id,
        outcome: stage.end?.outcome ?? null,
        calls,
        sections: sectionsOf(calls),
        agents: Arr.countBy(
          calls,
          (call) => childRunOf(call.toolName) !== undefined,
        ),
        needsYou: Arr.countBy(calls, (call) => call.detail?.kind === 'request'),
        costUsd,
      },
    ];
  });
}
