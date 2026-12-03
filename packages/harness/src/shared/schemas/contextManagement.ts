import { Schema } from 'effect';

import {
  NonNegativeFiniteSchema,
  NonNegativeIntSchema,
  PositiveIntSchema,
} from './nonNegativeInt';

/**
 * The one context-management event the run writes: a request's output
 * ceiling lowered to fit what the context window leaves.
 */
export const ContextManagementDataSchema = Schema.Struct({
  action: Schema.Literal('max_tokens_reduced'),
  contextWindow: PositiveIntSchema,
  utilizationBefore: NonNegativeFiniteSchema,
  details: Schema.optional(Schema.String),
  originalMaxTokens: PositiveIntSchema,
  reducedMaxTokens: PositiveIntSchema,
});

export type ContextManagementData = typeof ContextManagementDataSchema.Type;

const CompactionActivityFields = {
  activity: Schema.Literal('context_compaction'),
  operationId: Schema.NonEmptyString,
};

/**
 * Lifecycle event for one context-compaction operation, so hosts project one
 * stable activity row from its start through its end. A completed compaction
 * carries what it freed: the estimated tokens and the window share before
 * and after; an edit the agent asked for, with a replacement it wrote, also
 * how many messages it `replaced`.
 */
export const CompactionActivityDataSchema = Schema.Union([
  Schema.Struct({
    ...CompactionActivityFields,
    state: Schema.Literals(['started', 'failed', 'cancelled', 'skipped']),
  }),
  Schema.Struct({
    ...CompactionActivityFields,
    state: Schema.Literal('completed'),
    freed: Schema.Struct({
      tokens: Schema.Int,
      utilizationBefore: NonNegativeFiniteSchema,
      utilizationAfter: NonNegativeFiniteSchema,
    }),
    replaced: Schema.optional(NonNegativeIntSchema),
  }),
]);

/** One step of a compaction: started, or how it ended. */
export type CompactionActivityData =
  (typeof CompactionActivityDataSchema)['Type'];
/** How a compaction ended: every state but `started`. */
export type CompactionActivityOutcome = Exclude<
  CompactionActivityData['state'],
  'started'
>;

export const ContextStateDataSchema = Schema.Struct({
  inputTokens: NonNegativeIntSchema,
  contextWindow: PositiveIntSchema,
  utilizationPercent: NonNegativeFiniteSchema,
});

/** How full the context window is: the input tokens, the window, and
 *  their ratio as a percentage. */
export type ContextStateData = typeof ContextStateDataSchema.Type;
