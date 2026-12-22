// Third-party imports
import { Effect, Schema, type Scope } from 'effect';

// Local imports
import type {
  ITool,
  RequiresApproval,
  ToolCommand,
} from '@tools/core/ToolTypes';
import type { ToolCard, ToolDefinition, ToolResult } from '@shared/schemas';
import { executed, type ToolAnswer } from '@tools/core/result';

/**
 * A defined tool: plain data plus a `call` on its decoded input. An
 * anonymous object type so the SDK's `.d.ts` inlines it.
 */
export type DefinedTool<T, R = never, Name extends string = string> = Omit<
  ITool<Error, R>,
  'call' | 'command' | 'definition' | 'requiresApproval'
> & {
  readonly definition: ToolDefinition & { readonly name: Name };
  call(input: T): Effect.Effect<ToolResult, Error, Exclude<R, Scope.Scope>>;
  readonly command?: ToolCommand<T>;
  readonly requiresApproval?: RequiresApproval<T>;
};

/** What `defineTool` builds a tool from: its name and description, the
 *  schema of its input, and the `execute` that answers a decoded call. */
export type DefineToolOptions<
  T,
  R = never,
  V extends Schema.Json = Schema.Json,
> = Required<Pick<ToolDefinition, 'name' | 'description'>> &
  Pick<ITool, 'hostCapability' | 'lane' | 'scriptGlobal' | 'describe'> & {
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
    /** Whether a call needs a person's approval, and who asks. */
    requiresApproval?: RequiresApproval<T>;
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
 * Define a tool: `execute` on the model's input as `schema` decoded it,
 * which the run loop's dispatch does once per call. Every failure
 * propagates: the dispatch turns it into the call's error result, and logs
 * a defect as the tool's crash.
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
      // cast: the dispatch hands the card the input `schema` decoded.
      ...(card !== undefined && {
        card: card as (input: unknown) => ToolCard | undefined,
      }),
    },
    call: (input) =>
      Effect.scoped(
        execute(input).pipe(
          Effect.map((result): ToolResult =>
            typeof result === 'string' ? executed(result) : result,
          ),
        ),
      ),
  };
}
