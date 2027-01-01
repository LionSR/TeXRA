/**
 * Whether one call proceeds, decided once: what the call's `PreToolUse` hooks
 * said and how they rewrote it (`StepHooks.preToolUse`), then the final input
 * as its tool's schema reads it (`readCallInput`). A hook can deny or rewrite
 * a call; nobody is asked about one.
 */
import { isDeepStrictEqual } from 'node:util';

import { Cause, Effect, Exit, Result, Schema } from 'effect';

import type { ITool } from '@tools/core/ToolTypes';
import type { HookOutcome, ToolDefinition, ToolResult } from '@shared/schemas';
import type { CellError } from '@shared/session/runHistory';

import type { RunCall } from '../RunCall';
import type { SessionServices } from '../rootLaunch';
import type { PluginToolServices } from '@tools/toolServices';
import type { ToolCallHooks } from './hooks';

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

/** What a call's `PreToolUse` hooks said together: why they
 *  deny it, if they do, and the input they rewrote it to. Two different rewrites deny:
 *  the hooks disagree about what would run. */
const answerOf = (outcomes: readonly HookOutcome[]) => {
  const rewritten = outcomes.find((o) => o.updatedInput)?.updatedInput ?? null;
  const denials = outcomes.flatMap(({ plugin, denied, reason }) =>
    denied ? [`${reason} (hook of ${plugin})`] : [],
  );
  // Compared deeply: key order is not a different operation.
  if (
    outcomes.some(
      (o) => o.updatedInput && !isDeepStrictEqual(o.updatedInput, rewritten),
    )
  )
    denials.push('the hooks rewrote the call to different inputs');
  const deny = denials.length === 0 ? null : denials.join('\n');
  return { deny, rewritten };
};

const hookDenied = (why: string): ToolResult => ({
  status: 'error',
  error: `Blocked by a PreToolUse hook: ${why}`,
});

/** One call through the chain, over the `issued` input and its `hooks`: its
 *  rejection, else the tool's body on the final input as decoded, which
 *  `bodyStarts` is handed (and records) once the chain has let it run. A
 *  hook's rewrite is a new input, read once more by the tool's schema; the
 *  issued one was read where the call was dispatched. */
export const guardedToolCall = (
  tool: ITool<Error, PluginToolServices>,
  issued: CallInput,
  hooks: CallHooks = { outcomes: [], fromHook: (input) => input },
  bodyStarts: (input: CallInput) => Effect.Effect<void, CellError> = () =>
    Effect.void,
): ReturnType<
  ITool<Error, PluginToolServices | SessionServices | RunCall>['call']
> => {
  const { deny, rewritten } = answerOf(hooks.outcomes);
  if (deny !== null) return Effect.succeed(hookDenied(deny));
  return Effect.suspend(() => {
    const input =
      rewritten === null
        ? issued
        : readCallInput(tool.definition, hooks.fromHook(rewritten));
    const { decoded } = input;
    // A rewrite the tool's schema refuses is the hook's, and denies the call.
    if (rewritten !== null && Exit.isFailure(decoded))
      return Effect.succeed(
        hookDenied(
          `it rewrote the call to an input ${tool.definition.name} does not take.\n${Result.match(
            Cause.findError(decoded.cause),
            {
              onSuccess: (refused) => refused.message,
              onFailure: Cause.pretty,
            },
          )}`,
        ),
      );
    return Effect.andThen(
      bodyStarts(input),
      // An issued input its schema refuses fails the call, which the
      // dispatch reports as the tool's invalid parameters.
      Exit.isSuccess(decoded)
        ? tool.call(decoded.value)
        : Effect.failCause(decoded.cause),
    );
  });
};
