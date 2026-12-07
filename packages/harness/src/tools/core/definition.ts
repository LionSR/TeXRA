// Third-party imports
import { Cause, Effect, Result, Schema, type Scope } from 'effect';

// Local imports
import type { ITool, ToolCommand } from '@tools/core/ToolTypes';
import { logFailure } from '@logger/effectLog';
import {
  ToolError,
  type ToolCard,
  type ToolDefinition,
  type ToolResult,
} from '@shared/schemas';
import { findStorageWriteError } from '@shared/session/runHistory';
import { executed, type ToolAnswer } from '@tools/core/result';
import { toErrorMessage } from '@utils/errors/errorMessage';

const CHANNEL = 'tools';

/**
 * A defined tool: plain data plus a `call` that validates its input. An
 * anonymous object type so the SDK's `.d.ts` inlines it.
 */
export type DefinedTool<T, R = never, Name extends string = string> = Omit<
  ITool<Error, R>,
  'call' | 'command' | 'definition'
> & {
  readonly definition: ToolDefinition & { readonly name: Name };
  call(
    rawInput: unknown,
  ): Effect.Effect<ToolResult, Error, Exclude<R, Scope.Scope>>;
  readonly command?: ToolCommand<T>;
};

/** What `defineTool` builds a tool from: its name and description, the
 *  schema of its input, and the `execute` that answers a decoded call. */
export type DefineToolOptions<
  T,
  R = never,
  V extends Schema.Json = Schema.Json,
> = Required<Pick<ToolDefinition, 'name' | 'description'>> &
  Pick<
    ITool,
    | 'hostCapability'
    | 'lane'
    | 'scriptGlobal'
    | 'replay'
    | 'requiresApproval'
    | 'describe'
  > & {
    /** Decodes the model's input into `T`. */
    schema: Schema.Codec<T, unknown>;
    /** The schema of the `value` an executed result carries, which a script's
     *  call resolves to in place of `{ output, summary }`. Its encoded form
     *  must be JSON: `execute` returns that value, and the script's tool
     *  declaration is rendered from it. A tool without one is declared as
     *  resolving to `{ output, summary }`. */
    returns?: Schema.Codec<unknown, V>;
    /** The command a call runs, which the run loop gets approved before
     *  the body; the body never asks again. */
    command?: ToolCommand<T>;
    /** The card a call states from its decoded input (`ToolUseLog.card`).
     *  A call whose input does not decode gets none. */
    card?: (input: T) => ToolCard | undefined;
    /** The run body. Succeed with the text the model reads back, or with a
     *  whole `ToolResult` for a summary, attachments or facts; fail with
     *  an `Error` and the model reads its message, after the tool's name,
     *  as the call's error. */
    execute: (
      input: T,
    ) => Effect.Effect<ToolAnswer<NoInfer<V>> | string, Error, R>;
  };

/**
 * Define a tool: validate the model's input against `schema` and run
 * `execute`. Every failure propagates; the run loop's dispatch turns an
 * ordinary one into the call's error result, and a defect that is not a
 * `ToolError` is logged here as the tool's crash.
 *
 * A tool whose `execute` succeeds with a `ToolResult` carrying a `value`
 * hands a script that value in place of `{ output, summary }`; `returns`
 * types that value and tells the script what the call resolves to.
 */
export function defineTool<
  T,
  R = never,
  const Name extends string = string,
  V extends Schema.Json = Schema.Json,
>(
  def: DefineToolOptions<T, R, V> & { readonly name: Name },
): DefinedTool<T, R, Name> {
  const { name, description, returns, card, schema, execute, ...declared } =
    def;
  // Every issue, not the first: the model corrects its call in one go.
  const decode = Schema.decodeUnknownEffect(schema);
  const validate = (rawInput: unknown) => decode(rawInput, { errors: 'all' });
  return {
    // First, so a caller's stray `definition` or `call` cannot replace the
    // ones built here.
    ...declared,
    definition: {
      name,
      description,
      // The schema is the tool's only parameter representation; the
      // provider converters derive JSON Schema from it per request.
      schema,
      ...(returns !== undefined && { returns }),
      ...(card !== undefined && {
        card: (rawInput: unknown) => {
          const input = Schema.decodeUnknownResult(schema)(rawInput);
          return Result.getOrUndefined(Result.map(input, card));
        },
      }),
    },
    // Validate lazily in the caller's fiber. A failure, the input's
    // included, fails the call: the dispatch writes what the model reads.
    call: (rawInput) =>
      Effect.scoped(
        validate(rawInput).pipe(
          Effect.flatMap(execute),
          Effect.map((result): ToolResult =>
            typeof result === 'string' ? executed(result) : result,
          ),
          // A defect that is not the tool's own failure is a bug in the
          // tool: the model reads it as a failed call, so the log keeps its
          // cause, or nothing would.
          Effect.tapCause((cause) => {
            const error = Cause.squash(cause);
            return !Cause.hasDies(cause) ||
              Cause.hasInterrupts(cause) ||
              findStorageWriteError(cause) ||
              error instanceof ToolError
              ? Effect.void
              : logFailure(
                  CHANNEL,
                  `Tool ${name} crashed: ${toErrorMessage(error)}`,
                )(error);
          }),
        ),
      ),
  };
}
