/**
 * A task started in another project (`task` with `project`): the harness's
 * `OtherProjects` port as every TeXRA process serves it. The process layer
 * is built before anything that can open a second project exists, so the
 * port answers through this handle, which the background service fills
 * while it serves; in any other process the port refuses.
 */
import { Context, Effect, Layer, type Scope } from 'effect';

import { OtherProjects, type StartInProject } from '@texra-ai/worldline/host';
import { Rejected } from '@texra-ai/worldline/schemas';

/** The process's handle on its `OtherProjects` port. */
export class ProjectTasks extends Context.Service<
  ProjectTasks,
  {
    /** Answer the port with `start` until the caller's scope closes. */
    readonly serve: (
      start: StartInProject,
    ) => Effect.Effect<void, never, Scope.Scope>;
  }
>()('@texra-ai/texra/server/ProjectTasks') {
  /** The handle, and the port it answers beneath every session of the
   *  process. */
  static readonly layer = Layer.unwrap(
    Effect.sync(() => {
      let served: StartInProject | null = null;
      const start: StartInProject = (project, input) =>
        Effect.suspend(() =>
          served === null
            ? Effect.fail(
                new Rejected({
                  reason:
                    'Tasks of this project run in its own window, which can start no task in another project. Start the task here, or ask the person to open that project.',
                }),
              )
            : served(project, input),
        );
      return Layer.merge(
        Layer.succeed(OtherProjects)(start),
        Layer.succeed(ProjectTasks)({
          serve: (next) =>
            Effect.acquireRelease(
              Effect.sync(() => {
                served = next;
              }),
              () =>
                Effect.sync(() => {
                  served = null;
                }),
            ),
        }),
      );
    }),
  );
}
