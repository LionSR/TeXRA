/**
 * Shapes and field spellings shared by tool input schemas.
 */

// Third-party imports
import { Option, Schema, SchemaGetter } from 'effect';

/**
 * An optional tool-input field whose absence resolves to `fallback` before
 * `execute` ever sees it.
 *
 * The encoded side is `Schema.optional(Schema.NullOr(schema))`, deliberately
 * not `Schema.optional(schema)` with a decoding default. OpenAI-compatible
 * providers (DeepSeek, Kimi, …) represent an omitted optional field as an
 * explicit `null` in structured output, so the field must be nullable as well
 * as optional; `withDecodingDefault` substitutes only for an absent or
 * `undefined` field and would hand `null` straight through. The `?? fallback`
 * covers absent, `undefined` and `null` alike, which is why the decoded field
 * is required and not nullable, and use sites need no `== null` check of
 * their own.
 *
 * `description` is written on the encoded side: that is the side the model's
 * JSON Schema is generated from, and an annotation on the decoded side of a
 * transformation never reaches it.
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
 * An optional, nullable tool-input field with no default. The decoded value
 * stays nullish: it is `undefined` when the field is absent and `null` when the
 * model sends an explicit `null`, so `execute` coalesces it with `?? fallback`
 * (which covers both) or tests `== null`.
 *
 * Like {@link nullishWithDefault}, the encoded side is
 * `Schema.optional(Schema.NullOr(schema))`, not `Schema.optional(schema)`:
 * OpenAI-compatible providers (DeepSeek, Kimi, …) send an omitted optional
 * field as an explicit `null` in structured output, so the field must be
 * nullable as well as optional, and plain `Schema.optional(schema)` would fail
 * to decode that `null`. Unlike `nullishWithDefault`, this applies no decoding
 * transformation, so a `null` is kept rather than replaced by a fallback.
 * Naming the shape keeps every tool-input field that takes no default on the
 * one rule. `description` is written on the encoded side, which is where the
 * model's JSON Schema is generated from.
 */
export function optionalInput<S extends Schema.Top>(
  schema: S,
  description: string,
): Schema.optional<Schema.NullOr<S>> {
  return Schema.optional(Schema.NullOr(schema)).annotate({ description });
}

/**
 * A file tool's `path` field, as `resolveToolPath` (`@tools/pathResolution`)
 * reads it: absolute, or relative to the run's working directory.
 */
export const toolPathField = Schema.String.annotate({
  description: 'Absolute path or path relative to the run’s working directory.',
});

/**
 * A required tool-input string field that arrives trimmed and non-empty.
 *
 * The model sees a plain string carrying `description`, written on the encoded
 * side because that is the side the model's JSON Schema is generated from.
 * Decoding trims surrounding whitespace and rejects an empty result, so
 * `execute` receives a non-empty, trimmed value and needs no trim or presence
 * check of its own. Naming the shape keeps every described path/text field a
 * tool requires on the one spelling.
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
