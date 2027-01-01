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
import { NonNegativeIntSchema, RunIdSchema } from '@shared/schemas';

// Local file imports
import { defineTool } from '@tools/core/definition';
import { nullishWithDefault, optionalInput } from '@tools/core/inputSchema';
import { showConversation, waitForRuns } from './ExecutionsTool';
import { listExecutions } from './executions/executionListing';
import { readRun } from './executions/readRun';
import { sendToRun } from './executions/send';
import { projectField } from './executions/toolInput';

/** An MCP client gives up on a call after about a minute. */
const MAX_WAIT_SECONDS = 45;
const DEFAULT_WAIT_SECONDS = 20;
const DEFAULT_LIMIT = 20;

const id = RunIdSchema.annotate({ description: 'The session, by its ID.' });
const limit = nullishWithDefault(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
  DEFAULT_LIMIT,
  `Max entries to return. Default ${DEFAULT_LIMIT}.`,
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
      DEFAULT_WAIT_SECONDS,
      `Max seconds to wait, up to ${MAX_WAIT_SECONDS}. Default ${DEFAULT_WAIT_SECONDS}.`,
    ),
    ...messages,
  }),
  Schema.Struct({
    action: Schema.Literal('send'),
    id,
    message: Schema.NonEmptyString,
  }),
]);

export const SessionsTool = defineTool({
  name: 'sessions',
  description: `List, read or message the other chats open in the app you run in. When the user mentions another chat, session or agent, such as the chat of an agent they name, they mean one of these, not an app or browser tab.

- "list" shows this project's sessions, yours marked (you), and names the other open projects. Pass project to list one.
- "read" returns a session's newest messages, in this project. Pass offset for earlier ones.
- "wait" waits for a session in this project to change status, then reads it.
- "send" puts a message on a session of any open project, which wakes it if it is idle. The user approves each message to another project.`,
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
        if (input.action === 'send')
          return yield* sendToRun(runId, input.id, input.message);
        if (input.action === 'wait')
          yield* waitForRuns(runId, input.seconds, [input.id]);
        const { run } = yield* readRun(input.id);
        return yield* showConversation(run.id, input.offset, input.limit);
      }),
    ),
});
