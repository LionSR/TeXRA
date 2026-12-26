/** The records and pending messages the store reads from the listing. */
import type { CommitOrdinal, SessionRow, FactName } from '@shared/schemas';
import type { ApprovalGrants } from '@shared/approvalBypassKind';
import type { QueuedFollowUp } from './runRows';

/** The row of kind `T`. */
export type RowOf<T extends SessionRow['type']> = Extract<
  SessionRow,
  { type: T }
>;

/** Only a conversation has another turn to read a message. The identity
 * matters even if a script was registered as taking follow-ups. */
export const takesMessages = (
  run: Pick<RowOf<'run.start'>, 'identity' | 'takesFollowUps'>,
): boolean => run.identity.kind === 'agent' && run.takesFollowUps;

/** Whether each activation of the run ends after its cycle: a child, which a
 *  message resumes, and a run that takes none. */
export const endsAfterCycle = (
  run: Pick<RowOf<'run.start'>, 'identity' | 'takesFollowUps' | 'parent'>,
): boolean => run.parent !== null || !takesMessages(run);

/** Whether the run works in the background for its launcher: a child no
 *  call of the launcher awaits. Its end reports to the launcher's input and
 *  it takes a permit of the child-run budget; an awaiting call reads its
 *  child's end itself, and the child rides the call's permit. */
export const isBackgroundChild = (
  parent: RowOf<'run.start'>['parent'],
): boolean => parent !== null && parent.call?.awaited !== true;

type InputStatus = Pick<RunRows, 'start' | 'pausedAt' | 'inputClosed'>;

/** Pending input and the latest lifecycle rows that govern when it wakes the run. */
export type InboxState = InputStatus & {
  readonly followUps: readonly QueuedFollowUp[];
};

/** A sender needs only its own delivery and whether the input accepts it. */
export type DeliveryState = InputStatus & {
  /** The same delivery id was already accepted, even if it has since been read. */
  readonly delivered?: boolean;
};

/**
 * What a run's record rows say about it, each field from the rows its
 * comment names, as `recordAfter` (`runRowReads.ts`) applies them: what
 * `SessionLog.facts` serves, read from the newest row of each kind, and
 * what the session view keeps per run for the fields it shows.
 */
export type RunRows = {
  /** Its `run.start`, which names its parent edge (`start.parent`). */
  readonly start: RowOf<'run.start'> | null;
  /** Its latest `run.activate`, and the `run.end` of the lifecycle that
   *  began (null until it ends): a resumed run never carries an old end. */
  readonly activation: RowOf<'run.activate'> | null;
  readonly end: RowOf<'run.end'> | null;
  /** The stop asked of this lifecycle (`run.stop`), null until one is:
   *  why the run stopped, or is stopping. */
  readonly stop: RowOf<'run.stop'> | null;
  /** The user's last Stop since activation. It can come after the end,
   *  while a new opening still has no activation of its own. */
  readonly pausedAt: CommitOrdinal | null;
  /** Its input is closed: it was deleted (`run.removed`). */
  readonly inputClosed: boolean;
  /** Its latest `run.config` and `run.position`. */
  readonly launch: RowOf<'run.config'> | null;
  readonly position: RowOf<'run.position'> | null;
  /** Its title: the latest user `run.description`, else the latest one. */
  readonly title: RowOf<'run.description'> | null;
  /** Its latest model `run.description`, whose priced request (`usage`) is
   *  part of the run's spend whatever title stands. */
  readonly label: RowOf<'run.description'> | null;
  /** Its own grants: the latest `approval.policy`, else the snapshot its
   *  `run.start` carried. */
  readonly grants: ApprovalGrants | null;
  /** Each plugin row kind's latest row, by `plugin/kind` (`plugin.fact`):
   *  read through its plugin's own reader. */
  readonly facts: Readonly<Record<FactName, RowOf<'plugin.fact'>>>;
};
