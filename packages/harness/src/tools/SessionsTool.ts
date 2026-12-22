/**
 * `sessions`: the part of `executions` a coding agent's own chat is offered
 * over MCP, so it can talk to the project's other chats and to those of the
 * other open projects. It lists, reads, waits and sends through the same
 * functions, and has no way to stop a run, read files or query the history.
 */

// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports
import { openProject } from '@agent/runtime/peerSessions';
import { inToolSession } from '@agent/runtime/RunCall';
import { NonNegativeIntSchema, RunIdSchema } from '@shared/schemas';

// Local file imports
import { defineTool } from './core/definition';
import { nullishWithDefault, optionalInput } from './core/inputSchema';
import { readRun, showConversation, waitForRuns } from './ExecutionsTool';
import { listExecutions } from './executions/executionListing';
import { sendToRun } from './executions/send';
import { projectField } from './executions/toolInput';

/** An MCP client gives up on a call after about a minute. */
const MAX_WAIT_SECONDS = 45;

const id = RunIdSchema.annotate({ description: 'The session, by its ID.' });
const limit = nullishWithDefault(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  20,
  'Max entries to return. Default 20.',
);
const messages = {
  offset: optionalInput(
    NonNegativeIntSchema,
    'The first message to return, counted from 0. Omit for the newest.',
  ),
  limit,
};

const SessionsInputSchema = Schema.Union([
  Schema.Struct({
    action: Schema.Literal('list'),
    project: projectField,
    offset: nullishWithDefault(
      NonNegativeIntSchema,
      0,
      'How many sessions to skip.',
    ),
    limit,
  }),
  Schema.Struct({ action: Schema.Literal('read'), id, ...messages }),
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
    ...messages,
  }),
  Schema.Struct({
    action: Schema.Literal('send'),
    id,
    message: Schema.NonEmptyString,
    project: projectField,
  }),
]);

export const SessionsTool = defineTool({
  name: 'sessions',
  description: `Find, read and message the other TeXRA sessions: the user's other chats, whichever agent runs them.

- "list" shows this project's sessions, yours marked (you), and names the other open projects. Pass project to list one.
- "read" returns a session's newest messages, in this project. Pass offset for earlier ones.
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
          const read = readRun(input.id);
          const peer = yield* openProject(input.project);
          const { run } = yield* peer ? Effect.provide(read, peer) : read;
          return yield* sendToRun(runId, run, input.message, input.project);
        }
        if (input.action === 'wait')
          yield* waitForRuns(runId, input.seconds, [input.id]);
        const { run } = yield* readRun(input.id);
        return yield* showConversation(run.id, input.offset, input.limit);
      }),
    ),
});
