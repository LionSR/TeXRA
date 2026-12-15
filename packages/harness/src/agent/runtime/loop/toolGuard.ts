/**
 * Whether one call proceeds, decided once, in an order that makes a
 * permission cover the operation that actually runs: what the call's
 * `PreToolUse` hooks said and how they rewrote it (`StepHooks.preToolUse`),
 * the final input as its tool's schema reads it (`readCallInput`), then the
 * policy's one reading (`operationPermission`) over that input, whose ask
 * opens the call's request. The hooks' answer is on `RunCall.hook`
 * for the whole call: a tool whose body opens its own request (an edit's
 * review, a plan, a delegation proposal) is decided there, after its
 * proposal exists; a question it asks is no permission. A body's own
 * requests go through `callRequests`.
 */
import { isDeepStrictEqual } from 'node:util';

import { Cause, Context, Effect, Exit, Option, Result, Schema } from 'effect';

import {
  ToolContext,
  type CallRequests,
  type ITool,
} from '@tools/core/ToolTypes';
import {
  type HookOutcome,
  type RunId,
  type ToolDefinition,
  type ToolResult,
} from '@shared/schemas';
import { refusalResult } from '@tools/approval/refusalCopy';
import type { Approvals, CellError } from '@shared/session/runHistory';
import type {
  ApprovalOperation,
  HookAnswer,
} from '@shared/session/sessionApprovals';
import { previewLabel } from '@utils/text/stringUtils';

import { Interactions } from '../HostInteractions';
import { openRequest, operationPermission } from '../requests';
import { RunCall } from '../RunCall';
import type { AgentRunShape } from '../run/AgentRun';
import type { SessionServices } from '../rootLaunch';
import type { PluginToolServices } from '../ToolServices';
import type { ToolCallHooks } from './hooks';

/**
 * Ask about `ask.command` under the session's policy
 * (`operationPermission`) and, when it presents, the person: a `bash`
 * request of the run, answered by a surface's `request.decide`, or by the
 * grant that answers it turned on meanwhile, which answers every waiting
 * request it covers. `operation` says which grant that is: the shell's
 * command grant (`'bash'`), or, for another tool's call, the delegated-work
 * grant; a `PreToolUse` hook that asked leaves it to a person. The result
 * replaces the call when it is refused, `undefined` when it may run. The
 * guard's question for a guarded call, and a tool's own for a change it
 * asks about as a command.
 */
export const commandApproval = Effect.fn('commandApproval')(function* (
  runId: RunId,
  requests: CallRequests,
  hook: HookAnswer,
  ask: {
    readonly command: string;
    readonly cwd: string | undefined;
    readonly operation: Extract<ApprovalOperation, 'bash' | 'call'>;
  },
): Effect.fn.Return<ToolResult | undefined, never, Approvals | Interactions> {
  const answer = yield* operationPermission(runId, ask.operation, hook);
  if (answer === 'allow') return undefined;
  // The payload every host lists: a blank directory is dropped, so no
  // renderer decides what an empty `cwd` means.
  const cwd = ask.cwd?.trim();
  const decision =
    answer === 'present'
      ? yield* requests.open(
          {
            kind: 'bash',
            data: { command: ask.command, ...(cwd && { cwd }) },
          },
          { operation: ask.operation },
        )
      : answer;
  if (decision.action === 'approve') return undefined;
  const preview = previewLabel(ask.command);
  return refusalResult('Command', decision, {
    rejected: `User rejected command: ${preview}`,
    target: preview,
  });
});

/** What a call's `PreToolUse` hooks said, and how a rewrite reads. */
type CallHooks = Pick<ToolCallHooks, 'outcomes' | 'fromHook'>;

/**
 * A call's input as it was issued (`raw`: by the model, a script, or a
 * `PreToolUse` hook's rewrite) and as its tool reads it (`decoded`): the
 * value, the schema's refusal, or the defect of a schema whose own check
 * threw, which fails only the call that reads it.
 */
export interface CallInput {
  readonly raw: unknown;
  readonly decoded: Exit.Exit<unknown, Schema.SchemaError>;
}

/**
 * `raw` read once by the schema of the tool `definition` names, every issue
 * reported, as the model corrects its call in one go: its own schema, else
 * a JSON object for a tool whose parameters are a pass-through JSON Schema
 * (an MCP server's), else as issued. What the hooks, the guard and the card
 * read of the call, and what its body is handed.
 */
export const readCallInput = (
  definition: Pick<ToolDefinition, 'schema' | 'parameters'>,
  raw: unknown,
): CallInput => {
  const schema =
    definition.schema ??
    (definition.parameters ? Schema.JsonObject : undefined);
  return {
    raw,
    decoded: schema
      ? Schema.decodeUnknownExit(schema)(raw, { errors: 'all' })
      : Exit.succeed(raw),
  };
};

/** What a call's `PreToolUse` hooks said together, `deny` over `ask` over
 *  `allow`, and the input they rewrote it to. Two different rewrites deny:
 *  the hooks disagree about what would run. */
const answerOf = (outcomes: readonly HookOutcome[]) => {
  const rewritten = outcomes.find((o) => o.updatedInput)?.updatedInput ?? null;
  const denials = outcomes.flatMap(({ plugin, decision, reason }) =>
    decision === 'deny' ? [`${reason} (hook of ${plugin})`] : [],
  );
  // Compared deeply: key order is not a different operation.
  if (
    outcomes.some(
      (o) => o.updatedInput && !isDeepStrictEqual(o.updatedInput, rewritten),
    )
  )
    denials.push('the hooks rewrote the call to different inputs');
  // An `allow` about the input another hook then rewrote is about a
  // different operation.
  const hook = (['ask', 'allow'] as const).find((answer) =>
    outcomes.some(
      (o) =>
        o.decision === answer &&
        (answer === 'ask' || !rewritten || o.updatedInput !== null),
    ),
  );
  const deny = denials.length === 0 ? null : denials.join('\n');
  return { deny, hook, rewritten };
};

const hookDenied = (why: string): ToolResult => ({
  status: 'error',
  error: `Blocked by a PreToolUse hook: ${why}`,
});

/** The result that replaces the call when the chain stops it over its
 *  final `input`, and `undefined` when its body may run. */
const rejection = Effect.fn('toolUse.guard')(function* (
  tool: ITool<Error, PluginToolServices>,
  input: CallInput,
  hook: HookAnswer,
  rewritten: boolean,
): Effect.fn.Return<
  ToolResult | undefined,
  Error,
  PluginToolServices | SessionServices
> {
  const { command: declared, definition } = tool;
  // The loop asks about a command, a tool that requires approval, and a call
  // a hook asked about. A tool whose body opens its own request (`'inBody'`)
  // answers the hook there, from `RunCall.hook`.
  const asks =
    declared !== undefined ||
    tool.requiresApproval === true ||
    (hook === 'ask' && tool.requiresApproval === undefined);
  if (!asks && !rewritten) return undefined;
  // The chain reads the call's input as its tool reads it. A tool that
  // declares a command and no schema would have its text read the input
  // unchecked, so it is a defect, not a skip.
  if (!definition.schema && !definition.parameters && declared !== undefined)
    return yield* Effect.die(
      new Error(
        `Tool ${definition.name} declares a command and no schema: its text has no arguments to read.`,
      ),
    );
  const { decoded } = input;
  if (Exit.isFailure(decoded))
    // An issued input the schema refuses (or whose check threw) reaches no
    // prompt and no path: the call reports it. A rewrite it refuses is the
    // hook's, and denies the call.
    return rewritten
      ? hookDenied(
          `it rewrote the call to an input ${definition.name} does not take.\n${Result.match(
            Cause.findError(decoded.cause),
            {
              onSuccess: (refused) => refused.message,
              onFailure: Cause.pretty,
            },
          )}`,
        )
      : undefined;
  // `ITool` erases the command's input type to `never`. It was declared
  // (`defineTool`) against the type `definition.schema` decodes, and a
  // pass-through-schema tool's against the JSON object it checks.
  // cast: the command's declared input, per the note above.
  const read = decoded.value as never;
  const call = yield* ToolContext;

  if (!asks) return undefined;
  // The call as the prompt shows it: the tool's spelling, else its name and
  // its final input.
  const command = declared
    ? declared.text(read)
    : `${definition.name} ${JSON.stringify(read)}`;
  // The directory the approved command runs in, as the tool declared it.
  // `'unknown'`: the executor can name none, so the prompt names none rather
  // than a directory the approved command may not run in, and the call's own
  // directory is not read at all; a call with no command spelling runs in no
  // directory either. Otherwise the directory the call works in, which is
  // what a shell-shaped tool runs in.
  const cwd = declared && declared.cwd !== 'unknown' ? call.env.cwd : undefined;

  return yield* commandApproval(call.env.run.runId, call.requests, hook, {
    command,
    cwd,
    operation: declared?.grant ?? 'call',
  });
});

/** One call through the chain, over the `issued` input and its recorded
 *  `hooks`: its rejection, else the tool's body on the final input as
 *  decoded, which `bodyStarts` is handed (and records) once the chain has
 *  let it run. A hook's rewrite is a new input, read once more by the
 *  tool's schema; the issued one was read where the call was dispatched. */
export const guardedToolCall = (
  tool: ITool<Error, PluginToolServices>,
  issued: CallInput,
  hooks: CallHooks = { outcomes: [], fromHook: (input) => input },
  bodyStarts: (input: CallInput) => Effect.Effect<void, CellError> = () =>
    Effect.void,
): ReturnType<
  ITool<Error, PluginToolServices | SessionServices | RunCall>['call']
> => {
  const { deny, hook, rewritten } = answerOf(hooks.outcomes);
  if (deny !== null) return Effect.succeed(hookDenied(deny));
  // The hooks' answer is the call's: its command's request reads it as it
  // opens, and so does every request its body opens.
  return Effect.suspend(() => {
    const input =
      rewritten === null
        ? issued
        : readCallInput(tool.definition, hooks.fromHook(rewritten));
    return rejection(tool, input, hook, rewritten !== null).pipe(
      Effect.flatMap((rejected) =>
        rejected
          ? Effect.succeed(rejected)
          : Effect.andThen(
              bodyStarts(input),
              // An input its schema refuses fails the call, which the
              // dispatch reports as the tool's invalid parameters.
              Exit.isSuccess(input.decoded)
                ? tool.call(input.decoded.value)
                : Effect.failCause(input.decoded.cause),
            ),
      ),
    );
  }).pipe(Effect.updateService(RunCall, (call) => ({ ...call, hook })));
};

/**
 * One tool call's requests (`CallRequests`), each under the next id of the
 * call (`<responseId>/<callId>:<n>`), opened at the one door
 * (`openRequest`) on the session's services, with the hooks' answer of the
 * call it opens in. A request waits in the session's memory alone: a call
 * that runs again after its process exited asks again under the same ids.
 */
export const callRequests = (call: {
  readonly run: Pick<AgentRunShape, 'runId'>;
  readonly session: Context.Context<SessionServices>;
  readonly at: { readonly responseId: string; readonly callId: string };
}): CallRequests => {
  const { run, session, at } = call;
  const interactions = Context.get(session, Interactions);
  let opened = 0;
  return {
    open: (payload, opening) =>
      Effect.suspend(() => {
        opened += 1;
        const requestId = `${at.responseId}/${at.callId}:${opened}`;
        return Effect.gen(function* () {
          // The hook of the call the request opens in, read from its
          // fiber: `CallRequests` is public and requires nothing of its
          // caller.
          const call = yield* Effect.serviceOption(RunCall);
          const hook = Option.isSome(call) ? call.value.hook : undefined;
          return yield* openRequest(run.runId, requestId, payload, {
            ...(opening?.preview && { preview: opening.preview }),
            ...(opening?.operation && { operation: opening.operation }),
            ...(hook && { hook }),
          });
        }).pipe(Effect.provide(session));
      }),
    present: interactions.emit,
  };
};
