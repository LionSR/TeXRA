/**
 * What opening a session supplies (`OpenOptions`, `SessionHandleInit`) and
 * the shape of its requests (`SessionRequestsShape`, served as
 * `SessionRequests`). A session is one per workspace storage root, built
 * and held by the process's session map (`SessionMap`, which `Sessions`
 * reads); its layer serves each owner it built as its own service, which a
 * run-scoped caller reads from context, never through a module singleton.
 * It has no readiness gate: a restored session is usable the moment it
 * exists, and the view's `readOnly` and `group` rules decide how a run with
 * no loop here reads.
 */

import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type {
  RequestError,
  OutcomeOf,
  RuntimeCommand,
} from '@shared/session/runtimeRequest';
import type { SessionView } from '@shared/session/sessionView';
import type { Effect } from 'effect';

import type { SessionServices } from './rootLaunch';

/** How a root's session is opened. A later open of the same root gets the
 *  session already there, and must ask for the same store: one that
 *  differs fails with `SessionOptionsConflict`. What `answeredFromView`
 *  says is read only by the open that builds the session. */
export interface OpenOptions {
  /** Keep the session's history in the root's SQLite store (under
   *  `roots.storage`, the store every host keeps), so a later process
   *  reopens it and resumes its runs. Absent, the store is in memory and
   *  ends with the session. */
  readonly persistent?: boolean;
  /**
   * True when a person is present to answer the runs' requests from the
   * view (`request.decide`), as in an editor window. Absent or false,
   * nobody can answer until a host with an `approve` handler attaches
   * ({@link Session.attach}), so every request is denied. A session
   * resumes nothing at open either way: a run a closed or crashed process
   * left unfinished is listed as interrupted and continues on a resume.
   */
  readonly answeredFromView?: boolean;
}

/**
 * What opening a session supplies (`openSession`): the caller's
 * options as it gave them, and the roots it opened. The event layer is the
 * session's own, built per workspace root, so a separately injected event
 * layer could not silently drop a session's facts onto one nobody reads.
 */
export interface SessionHandleInit extends OpenOptions {
  /** The workspace this session works on: the opener is the one caller that
   *  knows which project it opened. */
  readonly roots: WorkspaceRoots;
}

/**
 * Everything one session's requests are: the one handler of every request a
 * surface issues. A run's own questions to a person are rows of the run,
 * opened and decided through `agent/runtime/requests.ts`.
 * Built by the session layer over that session's log (`SessionRequests.ts`);
 * one value per session, so two sessions accept, serialize and answer
 * requests independently. A surface's request reads the session's runs and
 * owners from its caller's context: the session's own, which the SDK and
 * the session's fibers provide.
 */
export interface SessionRequestsShape {
  /** Answer a surface's request once: its kind's {@link OutcomeOf}, or an
   *  error. `listed` is the session's view a caller already read cold for
   *  the requests it sends (one per run of a listing it deletes), which the
   *  request reads in place of its own. */
  readonly request: <R extends RuntimeCommand>(
    req: R,
    listed?: SessionView,
  ) => Effect.Effect<OutcomeOf<R['kind']>, RequestError, SessionServices>;
}
