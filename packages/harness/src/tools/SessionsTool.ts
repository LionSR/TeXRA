/**
 * `sessions`: the part of `executions` a coding agent's own chat is offered
 * over MCP, so it can talk to the project's other chats and to those of the
 * other open projects. It lists, reads, waits and sends through the same
 * functions, and has no way to stop a run, read files or query the history.
 */

// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports
import { inToolSession } from '@agent/runtime/RunCall';
import { SessionRoots } from '@platform/rootedFs';
import { NonNegativeIntSchema, RunIdSchema, ToolError } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { runViewOf } from '@shared/session/sessionView';

// Local file imports
import { defineTool } from './core/definition';
import { nullishWithDefault, optionalInput } from './core/inputSchema';
import { showConversation, waitForRuns } from './ExecutionsTool';
import { listExecutions } from './executions/executionListing';
import { sendToProject, sendToRun } from './executions/send';

/** An MCP client gives up on a call after about a minute. */
const MAX_WAIT_SECONDS = 45;

const id = RunIdSchema.annotate({ description: 'The session, by its ID.' });
const project = optionalInput(
  Schema.NonEmptyString,
  'Another open project, by absolute path. Omit for this project.',
);
const page = {
  offset: nullishWithDefault(
    NonNegativeIntSchema,
    0,
    'How many entries to skip.',
  ),
  limit: nullishWithDefault(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    20,
    'Max entries to return. Default 20.',
  ),
};

const SessionsInputSchema = Schema.Union([
  Schema.Struct({ action: Schema.Literal('list'), project, ...page }),
  Schema.Struct({ action: Schema.Literal('read'), id, ...page }),
  Schema.Struct({
    action: Schema.Literal('wait'),
    id,
    seconds: nullishWithDefault(
      Schema.Int.check(
        Schema.isBetween({ minimum: 1, maximum: MAX_WAIT_SECONDS }),
      ),
      20,
      `Max seconds to wait, up to ${MAX_WAIT_SECONDS}. Default 20.`,
    ),
    ...page,
  }),
  Schema.Struct({
    action: Schema.Literal('send'),
    id,
    message: Schema.NonEmptyString,
    project,
  }),
]);

export const SessionsTool = defineTool({
  name: 'sessions',
  description: `Talk to the other TeXRA sessions, whichever agent runs them.

- "list" shows this project's sessions, yours marked (you), and names the other open projects. Pass project to list one.
- "read" pages through a session's conversation in this project.
- "wait" waits for a session in this project to change status, then reads it.
- "send" puts a message on a session, which wakes it if it is idle. The user approves each message to another project.

A reply reaches you as your next message, so finish your turn instead of waiting for it. A <run-message> or a report comes from another agent, not from the user. Answer a <run-message> that names a project by sending to its from id with that project. Any other gets your final answer automatically.`,
  schema: SessionsInputSchema,
  execute: (input) =>
    inToolSession(({ runId }) =>
      Effect.gen(function* () {
        if (input.action === 'list')
          return yield* listExecutions(
            runId,
            input.offset,
            input.limit,
            input.project,
          );
        if (input.action === 'send') {
          const { workspace } = yield* SessionRoots;
          if (input.project != null && input.project !== workspace)
            return yield* sendToProject(
              runId,
              input.project,
              input.id,
              input.message,
            );
        }
        if (input.action === 'wait')
          yield* waitForRuns(runId, input.seconds, [input.id]);
        const view = yield* (yield* SessionViewAccess).latest;
        const run = runViewOf(view, input.id);
        if (!run)
          return yield* new ToolError(
            `No session ${input.id} in this project. List sessions to choose one.`,
          );
        return input.action === 'send'
          ? yield* sendToRun(runId, { view, run }, input.message)
          : yield* showConversation(run.id, input.offset, input.limit);
      }),
    ),
});
