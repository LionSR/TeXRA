/**
 * Whether one call proceeds, decided once, in an order that makes a
 * permission cover the operation that actually runs: what the call's
 * `PreToolUse` hooks said and how they rewrote it (`StepHooks.preToolUse`),
 * the final input as its tool's schema reads it (`readCallInput`), then the
 * policy's one reading (`requestApproval`) over that input, whose ask
 * opens the call's request. The hooks' answer is on `RunCall.hook`
 * for the whole call: a tool whose body opens its own request (an edit's
 * review, a delegation proposal) is decided there, after its
 * proposal exists; a question it asks is no permission. A body's own
 * requests read the same hook from the calling fiber.
 */
import { isDeepStrictEqual } from 'node:util';

import { Cause, Effect, Exit, Option, Result, Schema } from 'effect';

import { ToolContext, type ITool } from '@tools/core/ToolTypes';
import {
  toJsonValue,
  type HookOutcome,
  type RequestPayload,
  type RunId,
  type ToolDefinition,
  type ToolResult,
} from '@shared/schemas';
import { declineResult } from '@tools/core/declineCopy';
import type { Approvals, CellError } from '@shared/session/runHistory';
import type { HookAnswer } from '@shared/session/sessionApprovals';
import { previewLabel } from '@utils/text/stringUtils';

import { requestApproval } from '../requests';
import { RunCall, type RunToolCall } from '../RunCall';
import type { SessionServices } from '../rootLaunch';
import type { PluginToolServices } from '@tools/toolServices';
import type { ToolCallHooks } from './hooks';

/** Ask about one call before its body starts: `undefined` once it is
 *  approved, else the result that replaces the call's. */
const callApproval = Effect.fn('callApproval')(function* (
  runId: RunId,
  hook: HookAnswer,
  request: Extract<RequestPayload, { kind: 'bash' | 'toolCall' }>,
): Effect.fn.Return<
  Extract<ToolResult, { status: 'error' }> | undefined,
  never,
  Approvals
> {
  const decision = yield* requestApproval({ runId, hook }, request);
  if (decision.action === 'approve') return undefined;
  const [subject, target] =
    request.kind === 'bash'
      ? ['Command', previewLabel(request.data.command)]
      : ['Call', request.data.tool];
  return declineResult(subject, decision, {
    rejected: `User rejected ${subject.toLowerCase()}: ${target}`,
    target,
  });
});

/** Ask about a tool call itself, showing the person its `input` as the JSON
 *  the tool takes. */
export const toolCallApproval = (
  call: Pick<RunToolCall, 'runId' | 'hook'>,
  tool: string,
  input: unknown,
) =>
  callApproval(call.runId, call.hook, {
    kind: 'toolCall',
    data: { tool, input: toJsonValue(input) },
  });

/** What a call's `PreToolUse` hooks said, and how a rewrite reads. */
type CallHooks = Pick<ToolCallHooks, 'outcomes' | 'fromHook'>;

/**
 * A call's input as it was issued (`raw`: by the model, a script, or a
 * `PreToolUse` hook's rewrite) and as its tool reads it (`decoded`): the
 * value, the schema's rejection, or the defect of a schema whose own check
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
  const { command: declared, definition, requiresApproval } = tool;
  // The loop asks about a command, a tool that requires approval, and a call
  // a hook asked about. A call whose body opens its own request (`inBody`)
  // answers the hook there, from `RunCall.hook`.
  const asks =
    declared !== undefined ||
    requiresApproval === true ||
    (hook === 'ask' && requiresApproval !== 'inBody');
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
  // `ITool` erases a declaration's input type to `never`. It was declared
  // (`defineTool`) against the type `definition.schema` decodes, and a
  // pass-through-schema tool's against the JSON object it checks.
  // cast: the declared input, per the note above.
  const read = decoded.value as never;
  const call = yield* ToolContext;

  if (!asks) return undefined;
  if (declared === undefined) {
    if (typeof requiresApproval === 'object' && requiresApproval.inBody(read))
      return undefined;
    // The person reads what the tool reads, as the JSON its schema takes: a
    // decoded value can be one that JSON has no text for. A schema that only
    // decodes leaves the input as issued.
    const shown = definition.schema
      ? Option.getOrElse(
          Schema.encodeUnknownOption(definition.schema)(read),
          () => input.raw,
        )
      : read;
    return yield* toolCallApproval(
      { runId: call.runId, hook },
      definition.name,
      shown,
    );
  }
  const cwd = call.env.cwd?.trim();
  return yield* callApproval(call.runId, hook, {
    kind: 'bash',
    data: { command: declared(read), ...(cwd && { cwd }) },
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
