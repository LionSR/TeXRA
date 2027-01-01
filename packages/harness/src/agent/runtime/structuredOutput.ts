import {
  Effect,
  JsonSchema,
  Predicate,
  Schema,
  SchemaRepresentation,
} from 'effect';

import type { ITool, ToolContext } from '@tools/core/ToolTypes';
import { inRunSession } from '@agent/runtime/RunCall';
import {
  convertToolSchema,
  mapSubschemas,
  type JSONSchemaObject,
} from '@tools/core/toolSchema';
import {
  ToolError,
  STRUCTURED_OUTPUT_TOOL_NAME,
  type ToolResult,
} from '@shared/schemas';
import { formatBytes } from '@utils/text/stringUtils';
import { defineTool } from '@tools/core/definition';

type StructuredOutputSchema = {
  readonly jsonSchema: JSONSchemaObject;
  readonly schema: Schema.Codec<unknown, unknown>;
};

// A sandbox schema is compiled on the host, so an unbounded tree is a host DoS.
// The depth and node caps count objects only; the size cap bounds scalar-heavy
// keywords (a million-element `enum`).
const MAX_SANDBOX_SCHEMA_DEPTH = 12;
const MAX_SANDBOX_SCHEMA_NODES = 1000;
const MAX_SANDBOX_SCHEMA_BYTES = 128 * 1024;

// Property names that could reach Object.prototype when the compiler builds
// the schema object.
const FORBIDDEN_SCHEMA_PROPERTY_KEYS = [
  '__proto__',
  'constructor',
  'prototype',
];

/**
 * Guard a JSON Schema a model or a sandboxed script authored (untrusted) before
 * it is compiled on the host. Rejects `pattern`/`patternProperties`/`format`
 * (compiled to host RegExps: a ReDoS vector), `$ref`/`$dynamicRef`,
 * prototype-polluting property keys, and trees past the caps.
 */
function assertSafeSandboxSchema(schema: unknown): void {
  if (JSON.stringify(schema).length > MAX_SANDBOX_SCHEMA_BYTES) {
    throw new Error(
      `Structured output JSON Schema exceeds the ${formatBytes(MAX_SANDBOX_SCHEMA_BYTES)} size limit.`,
    );
  }
  let nodeCount = 0;
  const walk = (node: unknown, depth: number): void => {
    if (!Predicate.isObject(node)) return;
    if (depth > MAX_SANDBOX_SCHEMA_DEPTH) {
      throw new Error(
        `Structured output JSON Schema is nested deeper than the ${MAX_SANDBOX_SCHEMA_DEPTH}-level limit.`,
      );
    }
    nodeCount += 1;
    if (nodeCount > MAX_SANDBOX_SCHEMA_NODES) {
      throw new Error(
        `Structured output JSON Schema exceeds the ${MAX_SANDBOX_SCHEMA_NODES}-node limit.`,
      );
    }
    if ('pattern' in node || 'patternProperties' in node)
      throw new Error(
        'Structured output JSON Schema cannot use pattern or patternProperties.',
      );
    if ('format' in node)
      throw new Error('Structured output JSON Schema cannot use format.');
    if ('$ref' in node || '$dynamicRef' in node)
      throw new Error(
        'Structured output JSON Schema cannot use $ref; inline the definition instead.',
      );
    mapSubschemas(node, (child, _keyword, name) => {
      if (name !== undefined && FORBIDDEN_SCHEMA_PROPERTY_KEYS.includes(name))
        throw new Error(
          `Structured output JSON Schema cannot declare a "${name}" property.`,
        );
      walk(child, depth + 1);
      return child;
    });
  };
  walk(schema, 0);
}

/**
 * Normalize a structured-output schema at its boundary: a JSON Schema,
 * authored as draft 2020-12, the dialect the provider-facing conversion
 * emits, compiled to the schema that validates the result.
 */
export function normalizeStructuredOutputSchema(
  input: Record<string, unknown>,
): StructuredOutputSchema {
  assertSafeSandboxSchema(input);
  // A schema compiled from JSON Schema decodes plain JSON with no services;
  // cast: `fromJsonSchemaDocument` only states `Schema.Top`.
  const schema = SchemaRepresentation.fromJsonSchemaDocument(
    JsonSchema.fromSchemaDraft2020_12(input),
  ) as Schema.Codec<unknown, unknown>;
  const jsonSchema = convertToolSchema({ schema });
  if (jsonSchema?.type !== 'object') {
    const got =
      typeof jsonSchema?.type === 'string'
        ? `type "${jsonSchema.type}"`
        : 'no object root';
    throw new Error(
      `Structured output schema must be an object at the root (got ${got}). Wrap a scalar or array result in an object property.`,
    );
  }
  return { jsonSchema, schema };
}

/**
 * The tool a run with an output schema ends by calling. The run loop decodes
 * the call first, so an invalid one surfaces a `SchemaError` the model
 * self-corrects. The finished result, marked `submitsOutput`, is the run's
 * structured output (`RunState.structured`).
 */
export function buildTerminalTool(
  input: Record<string, unknown>,
): ITool<Error, ToolContext> {
  const { schema } = normalizeStructuredOutputSchema(input);

  return defineTool<unknown, ToolContext>({
    name: STRUCTURED_OUTPUT_TOOL_NAME,
    description:
      'Submit the final result. Call this exactly once, with the complete result, when the task is done.',
    schema,
    // Whether the run has submitted is its rows' answer, so a resumed run
    // refuses a second submission as the live one does.
    execute: Effect.fn('structuredOutput.execute')(function* (input) {
      const state = yield* inRunSession((call) => call.state);
      if (state.structured != null) {
        return yield* new ToolError(
          'submit_output can only be accepted once per run.',
        );
      }
      const value = yield* Schema.decodeUnknownEffect(Schema.Json)(input);
      return {
        status: 'executed',
        endTurn: true,
        value,
        submitsOutput: true,
        summary: 'Structured output captured.',
        output: 'Structured output captured.',
      } satisfies ToolResult;
    }),
  });
}
