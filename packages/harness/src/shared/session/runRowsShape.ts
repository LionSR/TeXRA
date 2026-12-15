/** The records and pending messages the store reads from the listing. */
import type { SessionRow, FactName } from '@shared/schemas';
import type { ApprovalGrants } from '@shared/approvalBypassKind';
import type { QueuedFollowUp } from './runRows';

/** The row of kind `T`. */
export type RowOf<T extends SessionRow['type']> = Extract<
  SessionRow,
  { type: T }
>;

type InputStatus = Pick<RunRows, 'end' | 'stop' | 'inputClosed'>;

/** Pending input and the latest lifecycle rows that govern when it wakes the run. */
export type InboxState = InputStatus & {
  readonly followUps: readonly QueuedFollowUp[];
};

/** A sender needs only its own delivery and the run's stop and end. */
export type DeliveryState = InputStatus & {
  /** Absent on the first send. */
  readonly previous: { readonly queued: boolean } | undefined;
};

/** The part of a run's record needed to decide whether it can continue.
 *  Every one of these rows also appears in the listing. */
export type ListedRunRecord = Pick<
  RunRows,
  'start' | 'end' | 'config' | 'facts'
>;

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
  /** Its input is closed: it was deleted (`run.removed`). */
  readonly inputClosed: boolean;
  /** Its latest `run.report`, `run.config` and `run.position`. */
  readonly report: string | null;
  readonly config: RowOf<'run.config'>['config'] | null;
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
