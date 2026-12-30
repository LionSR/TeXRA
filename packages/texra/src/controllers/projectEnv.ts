import { Effect } from 'effect';
import { workspaceEnvironmentLayer } from '@texra-ai/worldline/host';
import { ensureError } from '@texra-ai/worldline/schemas';

/**
 * A window's read or write of its project's credentials, under the project's
 * `.env` over the process's: the keys a run of this project would use. One
 * process can hold several projects, so its own environment does not answer
 * for one of them. The file is read each time. One that cannot be read dies
 * in its layer; here it fails the work, so the caller can say why.
 */
export const underProjectEnv =
  (workspace: string | undefined) =>
  <A, E, R>(work: Effect.Effect<A, E, R>) =>
    work.pipe(
      Effect.provide(workspaceEnvironmentLayer(workspace)),
      Effect.catchDefect((defect) => Effect.fail(ensureError(defect))),
    );
