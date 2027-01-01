/**
 * Shapes and field spellings shared by tool input schemas.
 */
import { Option, Schema, SchemaGetter } from 'effect';

/**
 * An optional tool-input field whose absence resolves to `fallback` before
 * `execute` ever sees it.
 *
 * The encoded side is nullable because OpenAI-compatible providers (DeepSeek,
 * Kimi, …) send an omitted optional field as an explicit `null`, which
 * `withDecodingDefault` would hand straight through. `description` is written
 * on the encoded side, which the model's JSON Schema is generated from.
 */
export function nullishWithDefault<S extends Schema.Top>(
  schema: S,
  fallback: S['Type'],
  description: string,
): Schema.decodeTo<Schema.toType<S>, Schema.optional<Schema.NullOr<S>>> {
  return Schema.optional(Schema.NullOr(schema))
    .annotate({ description })
    .pipe(
      Schema.decodeTo(Schema.toType(schema), {
        decode: SchemaGetter.transformOptional((value) =>
          Option.some(Option.getOrUndefined(value) ?? fallback),
        ),
        encode: SchemaGetter.passthrough(),
      }),
    );
}

/**
 * An optional tool-input field with no default: `undefined` when absent and
 * `null` when the model sends one, so `execute` tests `== null`. Nullable and
 * described on the encoded side as {@link nullishWithDefault} is.
 */
export function optionalInput<S extends Schema.Top>(
  schema: S,
  description: string,
): Schema.optional<Schema.NullOr<S>> {
  return Schema.optional(Schema.NullOr(schema)).annotate({ description });
}

/** A file tool's `path` field, as `resolveToolPath` reads it. */
export const toolPathField = Schema.String.annotate({
  description: 'Absolute path or path relative to the run’s working directory.',
});

/**
 * A required tool-input string field that arrives trimmed and non-empty,
 * `description` on the encoded side, which the model's JSON Schema is generated
 * from.
 */
export function describedString(
  description: string,
): Schema.Codec<string, string> {
  return Schema.String.annotate({ description }).pipe(
    Schema.decodeTo(Schema.Trim.check(Schema.isMinLength(1))),
  );
}

/** The longest time limit a tool call may ask for: a day. */
export const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;

/** A tool call's time limit in milliseconds, from one second to a day. */
export const TimeoutMsSchema = Schema.Int.check(
  Schema.isBetween({ minimum: 1000, maximum: MAX_TIMEOUT_MS }),
);

/** An optional {@link TimeoutMsSchema}. Each tool annotates it with what the
 *  limit stops. */
export const timeoutMsField = Schema.optional(Schema.NullOr(TimeoutMsSchema));
