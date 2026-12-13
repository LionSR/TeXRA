/**
 * The session view's shape. The session layer builds it
 * (`makeSessionViewAccess`); its tag is `SessionViewAccess`
 * (`runHistory.ts`).
 */

import type { RunId, TranscriptSubscription } from '@shared/schemas';
import type { Context, Effect, Scope, Stream } from 'effect';
import type { SessionInputs } from './sessionInputs';
import type { RunView, SessionView } from './sessionView';
import type { SessionViewUpdater } from './sessionViewUpdate';

/**
 * The session's view: the one state every renderer reads, the transport
 * replay it is built from, the transcript subscriptions that decide what it
 * holds, and the local state it keeps beside the rows.
 */
export interface SessionViewAccessShape {
  /** The current view, as the fiber that updates it last wrote it. */
  readonly current: () => SessionView;
  /** The current view, then every later one, ending when the updating fiber
   *  does (with its defect if it died), so a reader waiting on a view never
   *  hangs. */
  readonly changes: Stream.Stream<SessionView>;
  /** One run of the current view; its transcript tier is complete only
   *  while some port subscribes the run. */
  run(runId: RunId): RunView | undefined;
  /** The view rebuilt from the log as of this call: the listing tier of
   *  every run and the whole history of the runs named. Naming a run adds
   *  its transcript with the facts read off it (its latest line, its tool
   *  calls) and, where a row of its history does not decode, its
   *  unreadable status; its other facts are the listing's either way. */
  read(runIds: readonly RunId[]): Effect.Effect<SessionView>;
  /** A cold listing and the records that produced it, from one replay. */
  readonly listing: Effect.Effect<{
    readonly view: SessionView;
    readonly record: SessionViewUpdater['record'];
  }>;
  /** Ordered view inputs for one transport subscription: complete replay,
   *  then events before live text. */
  readonly inputs: Context.Service.Shape<typeof SessionInputs>['read'];
  /** As {@link SubscribeTranscripts}. */
  readonly subscribe: SubscribeTranscripts;
}

/** One subscriber's transcript set, held for the scope that subscribed it. */
export interface TranscriptInterest {
  /** Replace the set. */
  readonly set: (
    next: readonly TranscriptSubscription[],
  ) => Effect.Effect<void>;
}

/**
 * Subscribe `set`'s transcripts for the caller's scope; the handle replaces
 * the set in place. The view's set is the union over every subscriber.
 */
export type SubscribeTranscripts = (
  set: readonly TranscriptSubscription[],
) => Effect.Effect<TranscriptInterest, never, Scope.Scope>;
