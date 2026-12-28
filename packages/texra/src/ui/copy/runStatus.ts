/**
 * How a run's place reads in every renderer: its word, tone and glyph, the
 * label of the section a run list groups it into, and its loop position.
 * English copy for the session's status keys,
 * so the dock, the TUI and the trace viewer cannot word one thing two ways.
 */
import { Struct } from 'effect';
import {
  formatCompactDuration,
  isHeld,
  isInterrupted,
  runStatusKey,
  turnStartedAt,
  type RequestKind,
  type RunStatusKey,
  type RunView,
  type Stage,
} from '@texra-ai/worldline/schemas';
import type {
  CompactionActivityStatus,
  ToolRowModel,
  ToolRowStatus,
} from '@texra-ai/worldline/transcript';
import type { IconName } from '@ui/wa/iconNames';

/** Compact position label: `t2` for a run's second turn. */
export function formatLoopPositionLabel(
  turn: number | null,
): string | undefined {
  return turn == null ? undefined : `t${turn}`;
}

/** How long the run's turn has taken at `nowMs`; undefined while no turn's
 *  clock runs (`turnStartedAt`). */
export function turnElapsed(
  run: Pick<RunView, 'standing'>,
  nowMs: number,
): string | undefined {
  const startedAt = turnStartedAt(run);
  return startedAt === null
    ? undefined
    : formatCompactDuration(nowMs - startedAt);
}

/** A fact-only word every host paints in its own colour vocabulary. */
export type RunTone = 'running' | 'success' | 'danger' | 'neutral' | 'warning';

/** How a status of any kind is painted: its tone, and a glyph of its own
 *  only where the tone's glyph would say the wrong thing. */
export interface StatusLook {
  readonly tone: RunTone;
  readonly glyph?: IconName;
}

/** A status's word and how it is painted. */
interface StatusWord extends StatusLook {
  readonly word: string;
}

/** The word and tone of each status key (`runStatusKey`). */
const RUN_STATUS: Readonly<Record<RunStatusKey, StatusWord>> = Object.freeze({
  starting: Object.freeze({ word: 'Initializing', tone: 'running' }),
  resuming: Object.freeze({ word: 'Resuming', tone: 'running' }),
  running: Object.freeze({ word: 'Running', tone: 'running' }),
  waiting: Object.freeze({ word: 'Idle', tone: 'neutral' }),
  ready: Object.freeze({ word: 'Ready', tone: 'neutral' }),
  completed: Object.freeze({ word: 'Completed', tone: 'success' }),
  cancelled: Object.freeze({ word: 'Stopped', tone: 'neutral' }),
  failed: Object.freeze({ word: 'Failed', tone: 'danger' }),
  // Not a failure of the task: the plan's reset, or another way to pay,
  // lets it go on.
  limited: Object.freeze({
    word: 'Usage limit',
    tone: 'warning',
    glyph: 'clock',
  }),
  interrupted: Object.freeze({ word: 'Interrupted', tone: 'warning' }),
  // A question, not a warning: nothing went wrong, the run asks the person.
  waitingOnUser: Object.freeze({
    word: 'Waiting for input',
    tone: 'warning',
    glyph: 'circle-question',
  }),
});

/** How each section reads, in the order the sections are painted: its
 *  label, and the tone of a count of its runs, the tone of the status that
 *  puts a run there. */
export const RUN_SECTIONS = Object.freeze({
  waiting: RUN_STATUS.waitingOnUser,
  running: RUN_STATUS.running,
  interrupted: RUN_STATUS.interrupted,
  recent: Object.freeze({ word: 'Recent', tone: 'neutral' }),
});

type RunSection = keyof typeof RUN_SECTIONS;

/** The section a run list puts `run` in. */
export function runSection(run: RunView): RunSection {
  const status = runStatusKey(run);
  if (status === 'waitingOnUser') return 'waiting';
  if (status === 'interrupted') return 'interrupted';
  return isHeld(run) && run.standing.kind !== 'created' ? 'running' : 'recent';
}

/** A count of runs in one section, as a rollup reads it: `2 waiting for input`. */
export function sectionCountLabel(section: RunSection, count: string): string {
  return `${count} ${RUN_SECTIONS[section].word.toLowerCase()}`;
}

/** Task list headings in the order shared by the terminal and the sidebar.
 *  A task between turns is still open, so its heading does not say that it
 *  runs. */
export const RUN_LIST_SECTIONS = Object.freeze(
  Struct.keys(RUN_SECTIONS).map((section) =>
    Object.freeze({
      section,
      ...RUN_SECTIONS[section],
      ...(section === 'running' && { word: 'Active' }),
    }),
  ),
);

/** Shape cue per tone, the one glyph table every web painter reads. */
const TONE_GLYPH: Readonly<Record<RunTone, IconName>> = Object.freeze({
  running: 'circle',
  success: 'circle-check',
  danger: 'circle-exclamation',
  warning: 'triangle-exclamation',
  neutral: 'circle',
});

/** The web glyph a status shows: its own, else its tone's. */
export function statusGlyph(look: StatusLook): IconName {
  return look.glyph ?? TONE_GLYPH[look.tone];
}

/** How a tool call's status reads: in a card's status section, and as the
 *  card's own state, where an open call of an interrupted run reads as its
 *  run does. */
export const TOOL_STATUS: Readonly<Record<ToolRowStatus, StatusWord>> =
  Object.freeze({
    in_progress: Object.freeze({ word: 'Running', tone: 'running' }),
    completed: Object.freeze({ word: 'Completed', tone: 'success' }),
    failed: Object.freeze({ word: 'Failed', tone: 'danger' }),
    interrupted: RUN_STATUS.interrupted,
  });

/** The label of what the user told the model when deciding a tool call. */
export const TOOL_USER_FEEDBACK_LABEL = 'Feedback:';

/** What a tool card shows for a finished call that printed nothing. */
export const TOOL_NO_OUTPUT = '(no output)';

/** The shell exit status a failed call reported, as a tool card states it. */
export const toolExitLabel = (exitCode: number): string => `exit ${exitCode}`;

/** The look of a call the user answered with an instruction: their word,
 *  neither a success nor a failure of the tool. */
const TOOL_USER_FEEDBACK_LOOK: StatusLook = Object.freeze({
  tone: 'neutral',
  glyph: 'comment',
});

/**
 * How a tool card paints its state, in every host: the user's feedback
 * outranks the call's status (a rejection is their decision, not an error).
 * A card reads as an error exactly when this tone is `danger`.
 */
export function toolRowLook(
  model: Pick<ToolRowModel, 'status' | 'userInstruction'>,
): StatusLook {
  if (model.userInstruction !== undefined) return TOOL_USER_FEEDBACK_LOOK;
  return TOOL_STATUS[model.status];
}

/** How an auto-approval grant on a run paints, in every host: a caution
 *  while it is on, whichever kind of work it approves. */
export const RUN_GRANT_TONE = 'warning' satisfies RunTone;

/** The tone of a context compaction's activity row; its words are the
 *  row's label (`COMPACTION_ACTIVITY_LABEL`). */
export const COMPACTION_ACTIVITY_TONE: Readonly<
  Record<CompactionActivityStatus, RunTone>
> = Object.freeze({
  running: 'running',
  completed: 'success',
  failed: 'danger',
  skipped: 'neutral',
  interrupted: 'warning',
});

/** How one run reads, in every renderer. */
export function runStatus(run: RunView): StatusWord {
  return RUN_STATUS[runStatusKey(run)];
}

/** The word a status key reads as. */
export function runStatusLabel(key: RunStatusKey): string {
  return RUN_STATUS[key].word;
}

/** How waiting on the user is painted, for a row that reads so without
 *  being the waiting run (a call or a parent a request waits under). */
export const WAITING_ON_USER = RUN_STATUS.waitingOnUser;

/** What the requests waiting on the user are, as a count or a row's clock
 *  names them: approvals, questions, or both (`request`). */
export function waitingRequestNoun(kinds: readonly RequestKind[]): string {
  if (!kinds.includes('userQuestion')) return 'approval';
  return kinds.every((kind) => kind === 'userQuestion')
    ? 'question'
    : 'request';
}

/** A run's news as a notification says it, in the status's word:
 *  `Draft review: Waiting for input.` Every host that announces a run reads
 *  it, whatever event it announces on. */
export function runAttentionLine(
  run: Pick<RunView, 'title'>,
  key: RunStatusKey,
): string {
  return `${run.title}: ${RUN_STATUS[key].word}.`;
}

/** How a stage reads: the outcome it closed with, or, while it is open, as
 *  its run reads: interrupted when nobody drives the run any more (its
 *  process died before the run's end closed the stage), else running. */
export function stageStatus(
  stage: Pick<Stage, 'end'>,
  run: Pick<RunView, 'standing'>,
): StatusWord {
  return RUN_STATUS[
    stage.end?.outcome ?? (isInterrupted(run) ? 'interrupted' : 'running')
  ];
}

/**
 * The banner a run reads as, in every host: its banner, tooltip and copied
 * diagnostics. Null when it has nothing to say. An interrupted run
 * outranks a result its end lost.
 */
export function runNoticeText(
  run: Pick<RunView, 'statusNotice' | 'standing' | 'actions'>,
): string | null {
  if (isInterrupted(run))
    return run.actions.includes('resume')
      ? 'The process running this task stopped before it finished. Resume it to continue.'
      : 'The process running this task stopped before it finished.';
  return run.statusNotice;
}
