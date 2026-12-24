// Third-party imports
import { Effect, type FileSystem, Schema } from 'effect';
import { ToolContext } from '@texra-ai/worldline/plugins';

// Internal imports
import {
  OneBasedLineSchema,
  formatResultCount,
} from '@texra-ai/worldline/schemas';
import {
  resolveToolPath,
  describedString,
  executed,
  ToolError,
  defineTool,
  type ToolResult,
  optionalInput,
} from '@texra-ai/worldline/plugins';
import {
  EditorHost,
  type CommentRequest,
  type CommentThread,
  type EditorCapability,
} from '@texra/tools/editorHost';

/** Ask the editor attached for the session; the check covers a window that
 *  detaches mid-step. */
const ask = Effect.fn('InlineCommentTool.ask')(function* (
  request: CommentRequest,
) {
  const { env } = yield* ToolContext;
  const { inlineComments } = (yield* EditorHost).at(env.roots.storage);
  if (!inlineComments)
    return yield* new ToolError(
      'Comment threads are unavailable: no editor window with a Comments panel is open for this project.',
    );
  return yield* inlineComments(request).pipe(
    Effect.mapError(
      (error) =>
        new ToolError(
          `Inline comment ${request.command} failed: ${error.message}`,
          {
            cause: error,
          },
        ),
    ),
  );
});

const THREAD_ID_DESCRIPTION = 'The thread id returned by "add" or "list".';
const COMMENT_BODY_DESCRIPTION = 'The comment text (Markdown supported).';

const InlineCommentInputSchema = Schema.Union([
  // Built here rather than passed as a shape: the branch carries a
  // cross-field check.
  Schema.Struct({
    command: Schema.Literal('add').annotate({
      description: 'Open a new comment thread on a file range.',
    }),
    path: describedString(
      'File the comment anchors to. Absolute or relative to the run’s working directory.',
    ),
    line: OneBasedLineSchema.annotate({
      description: '1-based start line the comment anchors to.',
    }),
    endLine: optionalInput(
      OneBasedLineSchema,
      '1-based end line of the range. Defaults to the start line and must be greater than or equal to it.',
    ),
    body: Schema.NonEmptyString.annotate({
      description: COMMENT_BODY_DESCRIPTION,
    }),
  }).check(
    Schema.makeFilter((data) =>
      data.endLine == null || data.endLine >= data.line
        ? undefined
        : {
            path: ['endLine'],
            issue: 'endLine must be greater than or equal to line.',
          },
    ),
  ),
  Schema.Struct({
    command: Schema.Literal('reply').annotate({
      description: 'Append a comment to an existing thread.',
    }),
    threadId: Schema.NonEmptyString.annotate({
      description: THREAD_ID_DESCRIPTION,
    }),
    body: Schema.NonEmptyString.annotate({
      description: COMMENT_BODY_DESCRIPTION,
    }),
  }),
  Schema.Struct({
    command: Schema.Literal('resolve').annotate({
      description: 'Mark a thread resolved.',
    }),
    threadId: Schema.NonEmptyString.annotate({
      description: THREAD_ID_DESCRIPTION,
    }),
  }),
  Schema.Struct({
    command: Schema.Literal('unresolve').annotate({
      description: 'Reopen a resolved thread.',
    }),
    threadId: Schema.NonEmptyString.annotate({
      description: THREAD_ID_DESCRIPTION,
    }),
  }),
  Schema.Struct({
    command: Schema.Literal('list').annotate({
      description:
        "Read open threads and their comments, including the user's replies.",
    }),
    path: optionalInput(
      Schema.Trim.check(Schema.isMinLength(1)),
      'Restrict to one file (omit for all threads). Absolute or relative to the run’s working directory.',
    ),
  }),
]);

type InlineCommentInput = typeof InlineCommentInputSchema.Type;
type AddCommentInput = Extract<InlineCommentInput, { command: 'add' }>;
type ThreadInput = Extract<InlineCommentInput, { threadId: string }>;
type ListCommentInput = Extract<InlineCommentInput, { command: 'list' }>;

/** Render a thread for the agent: a header line plus each comment indented. */
function formatThread(thread: CommentThread, path: string): string {
  const range =
    thread.line === thread.endLine
      ? `${thread.line}`
      : `${thread.line}-${thread.endLine}`;
  const header = `[${thread.threadId}] ${path}:${range} (${
    thread.resolved ? 'resolved' : 'open'
  })`;
  const comments = thread.comments
    .map((comment) => `  ${comment.author}: ${comment.body}`)
    .join('\n');
  return comments ? `${header}\n${comments}` : header;
}

const addThread = Effect.fn('InlineCommentTool.addThread')(function* (
  input: AddCommentInput,
) {
  const call = yield* ToolContext;
  const { path, line, endLine, body } = input;
  const resolved = yield* resolveToolPath(call.env, path);
  const [thread] = yield* ask({
    command: 'add',
    absolutePath: resolved.absolute,
    line,
    endLine: endLine ?? line,
    body,
  });
  if (!thread)
    return yield* new ToolError('The editor opened no comment thread.');
  const summary = `Opened comment thread ${thread.threadId} at ${resolved.display}:${line}`;
  return executed(
    `${summary}\nThe user can reply or resolve it in the editor; read replies with the "list" command.`,
    summary,
  );
});

const CHANGED = {
  reply: 'Replied to',
  resolve: 'Resolved',
  unresolve: 'Reopened',
} satisfies Record<ThreadInput['command'], string>;

const changeThread = Effect.fn('InlineCommentTool.changeThread')(function* (
  input: ThreadInput,
) {
  if ((yield* ask(input)).length === 0)
    return executed(
      `No comment thread with id "${input.threadId}". Use the "list" command to see open threads.`,
      'Thread not found',
    );
  const summary = `${CHANGED[input.command]} comment thread ${input.threadId}`;
  return executed(summary, summary);
});

const listThreads = Effect.fn('InlineCommentTool.list')(function* (
  input: ListCommentInput,
) {
  const call = yield* ToolContext;
  const filter =
    input.path == null
      ? undefined
      : yield* resolveToolPath(call.env, input.path);
  const threads = yield* ask({
    command: 'list',
    absolutePath: filter?.absolute,
  });
  if (threads.length === 0) {
    return executed(
      filter
        ? `No comment threads in ${filter.display}.`
        : 'No comment threads are open.',
      'No comment threads',
    );
  }
  // The host reports absolute paths; the model reads each as the file tools
  // name it.
  const shown = yield* Effect.forEach(threads, (thread) =>
    Effect.map(resolveToolPath(call.env, thread.absolutePath), ({ display }) =>
      formatThread(thread, display),
    ),
  );
  const summary = formatResultCount(threads.length, 'comment thread');
  return executed(shown.join('\n\n'), summary);
});

function inlineComment(
  input: InlineCommentInput,
): Effect.Effect<
  ToolResult,
  ToolError,
  ToolContext | EditorHost | FileSystem.FileSystem
> {
  switch (input.command) {
    case 'add':
      return addThread(input);
    case 'list':
      return listThreads(input);
    default:
      return changeThread(input);
  }
}

export const InlineCommentTool = defineTool({
  name: 'inline_comment',
  // Offered while an editor attached for the session has a Comments UI.
  hostCapability: 'inlineComments' satisfies EditorCapability,
  description:
    'Leave inline comment threads in VS Code\'s Comments UI (gutter bubbles and Comments panel) so the user can reply or resolve them. Use "add" to open a thread on a file range, "reply" to append to a thread, "resolve" to resolve a thread, "unresolve" to reopen one, and "list" to read open threads and user replies. Use this tool for conversational, resolvable review notes. Use the diagnostics tool\'s "add" command for one-off lint-style critique squiggles.',
  schema: InlineCommentInputSchema,
  execute: inlineComment,
});
