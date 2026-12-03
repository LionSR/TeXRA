/**
 * The host's port for a task started in another project than the calling
 * run's (`task` with `project`). A session works on one project and opens
 * no other; only a host process that serves several can start a run in one
 * of them, so it serves this, and any other host leaves the default, which
 * refuses.
 */
import { Context, Effect } from 'effect';

import { ToolError, type RunId } from '@shared/schemas';
import type { StartRequestSchema } from '@shared/session/runtimeRequest';

/** Start a root run in the project at the folder `project`, as that
 *  project's session starts one, and answer its id once it exists. */
export type StartInProject = (
  project: string,
  start: typeof StartRequestSchema.Type,
) => Effect.Effect<RunId, Error>;

/** How a run starts a task in another project: a host that holds several
 *  projects provides it; by default a start fails with a `ToolError`. */
export const OtherProjects = Context.Reference<StartInProject>(
  '@texra-ai/worldline/session/OtherProjects',
  {
    defaultValue: () => () =>
      Effect.fail(
        new ToolError(
          'This host works on one project and can start no task in another. Start the task here, or ask the person to open that project.',
        ),
      ),
  },
);
