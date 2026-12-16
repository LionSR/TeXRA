/**
 * Host-neutral onboarding funnel.
 *
 * The funnel state is derived, never a mode the user (or code) sets:
 *
 *   0 — needs-credential  no usable credential, not previously declined
 *   1 — setup             credential present, first run not yet completed
 *   2 — done              a run has completed (or the user opted out)
 *
 * In States 0 and 1 the extension and the desktop show the welcome page in
 * place of the New-task state: the ways to connect a model in State 0, the
 * providers that are ready and the start of setup in State 1.
 *
 * The flags are user-scoped (global state), so a fresh workspace never
 * demotes a veteran back to State 0/1: `firstRunDone` wins. The credential
 * is the shown project's: each window (extension, desktop) computes
 * `hasCredential` under that project's `.env` over the process environment,
 * the key a run of that project would use, and reads and writes the flags
 * below through its `AppState` store. The terminal has no funnel: its chat
 * opens on the "Connect a model" panel when no credential is usable and
 * otherwise on the assistant. Every process that opens a session still
 * records the first completed turn ({@link recordFirstCompletedRun}).
 *
 * The derivation is {@link deriveOnboardingFunnelState}; each window's host
 * snapshot (`hostSnapshotSource.ts`) holds its inputs and follows them.
 */

import { Effect, Option, Schema, type Scope, Stream } from 'effect';
import {
  decodingDefault,
  RUN_OUTCOME,
  finishedTurns,
  runStatusKey,
  type SessionListing,
  type StateKey,
} from '@texra-ai/worldline/schemas';

import {
  Settings,
  logFailure,
  type StateStore,
  type StateWriteFailed,
} from '@texra-ai/worldline/plugins';
import type { OnboardingFunnelState } from '@texra/shared/session/hostSnapshot';
import type { Session } from '@texra-ai/worldline';

/** An onboarding flag: off until something sets it. */
const OnboardingFlagSchema = decodingDefault(Schema.Boolean, false);

/** "Skip for now" on the welcome page in State 0. The key keeps the CLI's spelling,
 *  under which it was first stored. */
const DECLINED_KEY = {
  key: 'cli.onboardingDeclined',
  schema: OnboardingFlagSchema,
} as const satisfies StateKey<boolean>;
/** A real run completed, or the user skipped setup. */
const FIRST_RUN_DONE_KEY = {
  key: 'onboarding.firstRunDone',
  schema: OnboardingFlagSchema,
} as const satisfies StateKey<boolean>;

/** Record whether the user chose "Skip for now" in State 0. */
export function setOnboardingDeclined(
  state: StateStore,
  declined: boolean,
): Effect.Effect<void, StateWriteFailed> {
  return Settings.setState(state, DECLINED_KEY, declined);
}

/** Record that a real run completed or the user skipped setup. */
export function setFirstRunDone(
  state: StateStore,
): Effect.Effect<void, StateWriteFailed> {
  return Settings.setState(state, FIRST_RUN_DONE_KEY, true);
}

/**
 * Record the first completed agent turn. Each process that opens
 * a session calls this beside the open. Closing the scope checks the view one
 * last time, so a process that exits as its run ends (a headless
 * `texra run`) still records it. Best-effort: the flag feeds the funnel, so a
 * failed read or write is logged and never reaches the session.
 */
export const recordFirstCompletedRun = Effect.fn('recordFirstCompletedRun')(
  function* (session: Session): Effect.fn.Return<void, never, Scope.Scope> {
    const state = session.roots.globalState;
    const done = Settings.state(state, FIRST_RUN_DONE_KEY);
    const failed = logFailure(
      'onboarding',
      'Failed to record the first completed turn',
    );
    // Keep only the marker of an unsuccessful check. A failed or
    // interrupted write still gets another chance at close.
    let checked: SessionListing['turnChanges'] | undefined;
    const hasCompletedRun = (view: SessionListing) => {
      for (const run of finishedTurns(view, checked)) {
        if (run.identity.kind !== 'agent') continue;
        const status = runStatusKey(run);
        if (status === 'waiting' || status === RUN_OUTCOME.COMPLETED)
          return true;
      }
      checked = view.turnChanges;
      return false;
    };
    let recorded = false;
    const record = Effect.gen(function* () {
      if (!(yield* done)) yield* setFirstRunDone(state);
      recorded = true;
    }).pipe(Effect.catch(failed));
    yield* Effect.addFinalizer(() =>
      !recorded && hasCompletedRun(session.view.current().listing)
        ? record
        : Effect.void,
    );
    yield* Effect.forkScoped(
      Effect.gen(function* () {
        recorded = yield* done.pipe(
          Effect.catch((error) => Effect.as(failed(error), false)),
        );
        if (recorded) return;
        const first = yield* session.view.listings.pipe(
          Stream.filter(hasCompletedRun),
          Stream.runHead,
        );
        if (Option.isSome(first)) yield* record;
      }),
    );
  },
);

/** The flags {@link readOnboardingFlags} reads, for a follower of their
 *  changes (`AppStateStore.changes`): another process may write them. */
export const ONBOARDING_FLAG_KEYS: readonly string[] = Object.freeze([
  DECLINED_KEY.key,
  FIRST_RUN_DONE_KEY.key,
]);

/** The user's two onboarding flags. */
export const readOnboardingFlags = (state: StateStore) =>
  Effect.all({
    declined: Settings.state(state, DECLINED_KEY),
    firstRunDone: Settings.state(state, FIRST_RUN_DONE_KEY),
  });

interface OnboardingFunnelInputs {
  /** A usable credential exists (a subscription or any provider API key). */
  hasCredential: boolean;
  /** The user saw the welcome page in State 0 and chose "Skip for now". */
  declined: boolean;
  /** An agent finished a turn or the user skipped setup. */
  firstRunDone: boolean;
}

/**
 * The funnel state from its three inputs. Entering State 1 never starts the
 * setup conversation, whose environment probe may install tools: the user
 * starts it from the welcome page.
 */
export function deriveOnboardingFunnelState(
  inputs: OnboardingFunnelInputs,
): OnboardingFunnelState {
  if (inputs.firstRunDone) return 'done';
  if (inputs.hasCredential) return 'setup';
  // A deliberate skip suppresses State 0 on subsequent launches; the user
  // gets the normal product until a credential appears (which re-enters the
  // funnel at State 1 because configuring a credential clears the flag).
  return inputs.declined ? 'done' : 'needs-credential';
}
