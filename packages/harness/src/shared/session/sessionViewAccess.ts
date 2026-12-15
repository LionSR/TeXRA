/**
 * The session view's shape. The session layer builds it
 * (`makeSessionViewAccess`); its tag is `SessionViewAccess`
 * (`runHistory.ts`).
 */

import type { RunId, TranscriptSubscription } from '@shared/schemas';
import type { Context, Effect, Scope, Stream } from 'effect';
import type { SessionInputs } from './sessionInputs';
import type { RunView, SessionView } from './sessionView';
import type { ListedRunRecord } from './runRowsShape';

/**
 * The session's view: the one state every renderer reads, the transport
 * replay it is built from, the transcript subscriptions that decide what it
 * holds, and the local state it keeps beside the rows.
 */
export interface SessionViewAccessShape {
  /** The current view, as the fiber that updates it last wrote it. */
  readonly current: () => SessionView;
  /** A snapshot holding every commit through the start of this read. */
  readonly latest: Effect.Effect<SessionView>;
  /** The current view, then every later one, ending when the updating fiber
   *  does (with its defect if it died), so a reader waiting on a view never
   *  hangs. */
  readonly changes: Stream.Stream<SessionView>;
  /** One run of the current view; its transcript tier is complete only
   *  while some port subscribes the run. */
  run(runId: RunId): RunView | undefined;
  /** A snapshot from storage with exactly the named transcripts, independent
   *  of the live subscriptions and any text still streaming. */
  read(runIds: readonly RunId[]): Effect.Effect<SessionView>;
  /** The top-level runs and their records at the same instant. */
  readonly listing: Effect.Effect<
    readonly {
      readonly run: RunView;
      readonly facts: ListedRunRecord | undefined;
    }[]
  >;
  /** Ordered inputs for one subscription, with committed events before
   *  the live text that follows them. */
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
