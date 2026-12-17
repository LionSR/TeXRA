/** Options and workspace roots for opening a session. */
import type { WorkspaceRoots } from '@platform/workspaceRoots';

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
