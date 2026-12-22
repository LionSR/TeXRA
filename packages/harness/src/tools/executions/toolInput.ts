/**
 * Input schema for the executions tool: one action per branch of a union.
 */

// Third-party imports
import { Option, Schema, SchemaGetter } from 'effect';

// Local imports
import { RunIdSchema, NonNegativeIntSchema } from '@shared/schemas';
import {
  EXECUTIONS_DEFAULT_ACTION,
  EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS,
  EXECUTIONS_WAIT_MAX_TIMEOUT_SECONDS,
  EXECUTIONS_WAIT_MIN_TIMEOUT_SECONDS,
  executionsWaitTimeoutSeconds,
} from '@shared/toolUse';

// Local file imports
import { nullishWithDefault, optionalInput } from '../core/inputSchema';
import { LineRangeSchema } from '../formatting';

/** Listing entries or conversation messages a call returns when it names no `limit`. */
export const EXECUTIONS_DEFAULT_LIMIT = 100;

/** A call's `limit`: how many listing entries or conversation messages it
 *  returns, at most 200. */
const limitField = (description: string) =>
  nullishWithDefault(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
    EXECUTIONS_DEFAULT_LIMIT,
    description,
  );

/** Virtual path: /executions, /executions/{id}, /executions/{id}/files, /executions/{id}/workspace-files/{path} */
const PathFieldSchema = Schema.String.annotate({
  description: 'Path starting with /executions',
});

/** A run is addressed in the caller's own project unless a call names
 *  another one. */
export const projectField = optionalInput(
  Schema.NonEmptyString,
  'Another open project, by absolute path. Omit for this project.',
);

const ViewActionSchema = Schema.Struct({
  path: PathFieldSchema,
  // `view` is the common no-op-preamble call, so an omitted `action` must
  // dispatch to this branch, and a structured-output provider's explicit
  // `action: null` (OpenAI-compatible APIs send null for an optional
  // field) must too: a union picks the first branch that decodes, and this
  // is the only one whose `action` takes null and absence.
  action: nullishWithDefault(
    Schema.Literal(EXECUTIONS_DEFAULT_ACTION),
    EXECUTIONS_DEFAULT_ACTION,
    'Read run data (returns immediately). Default action.',
  ),

  range: optionalInput(
    LineRangeSchema,
    'Line range [start, end] for paginating file and background-command output. Use offset and limit for conversation pagination.',
  ),

  /** Zero-based offset for list or conversation pagination. */
  offset: nullishWithDefault(
    NonNegativeIntSchema,
    0,
    'Zero-based offset into the executions list or conversation messages. Use with limit on /executions or /executions/{id}/conversation.',
  ),

  project: projectField,

  limit: limitField(
    'Max entries or conversation messages to return. Use on /executions or /executions/{id}/conversation.',
  ),
});

const WaitActionSchema = Schema.Struct({
  path: PathFieldSchema,
  action: Schema.Literal('wait').annotate({
    description:
      'Wait for a status change, then return the same data as view (avoids sleep-poll loops).',
  }),

  /** Run IDs to wait on (with /executions only; ignored on /executions/{id}). */
  ids: optionalInput(
    Schema.Array(RunIdSchema)
      .check(Schema.isMinLength(1))
      .check(Schema.isMaxLength(50)),
    'List of run IDs to wait on (with /executions only). ' +
      'Waits for any of the listed executions to change status. ' +
      'If omitted, waits for any active run.',
  ),

  /** Max seconds to wait. Default: 300. */
  timeout: optionalInput(
    Schema.Finite,
    `Max seconds to wait for a status change. Default: ${EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS}; finite values are clamped to the ${EXECUTIONS_WAIT_MIN_TIMEOUT_SECONDS}-${EXECUTIONS_WAIT_MAX_TIMEOUT_SECONDS} range.`,
  ).pipe(
    Schema.decodeTo(Schema.Finite, {
      decode: SchemaGetter.transformOptional((value) =>
        Option.some(executionsWaitTimeoutSeconds(Option.getOrUndefined(value))),
      ),
      encode: SchemaGetter.passthrough(),
    }),
  ),

  /** Zero-based offset for the /executions listing returned once the wait resolves. */
  offset: nullishWithDefault(
    NonNegativeIntSchema,
    0,
    'Zero-based offset into the executions list returned once the wait resolves (with /executions only).',
  ),

  limit: limitField(
    'Max entries in the executions list returned once the wait resolves (with /executions only).',
  ),
});

const KillActionSchema = Schema.Struct({
  path: PathFieldSchema,
  action: Schema.Literal('kill').annotate({
    description: 'Terminate a live run by ID.',
  }),
});

const SendActionSchema = Schema.Struct({
  path: PathFieldSchema,
  action: Schema.Literal('send').annotate({
    description:
      'Send a message to another run. The target reads it after its current turn, and any reply arrives as your own follow-up. One-shot runs do not accept messages.',
  }),
  message: Schema.NonEmptyString.annotate({
    description: 'The message for the run.',
  }),
  project: projectField,
});

const QueryActionSchema = Schema.Struct({
  path: PathFieldSchema,
  action: Schema.Literal('query').annotate({
    description:
      'Run one read-only SQL statement over the run-history views listed in the description.',
  }),
  sql: Schema.NonEmptyString.annotate({
    description:
      'One SELECT, WITH or VALUES statement, or an EXPLAIN of one; bind values as ?.',
  }),
  params: nullishWithDefault(
    Schema.Array(Schema.String),
    [],
    'Values for the ? placeholders in sql, in order, bound as text.',
  ),
});

export const ExecutionsToolInputSchema = Schema.Union([
  ViewActionSchema,
  WaitActionSchema,
  KillActionSchema,
  SendActionSchema,
  QueryActionSchema,
]);

export type ExecutionsToolInput = typeof ExecutionsToolInputSchema.Type;
