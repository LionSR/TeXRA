/**
 * Model picker rows as the hosts send them to their views. Kept free of
 * any IPC message wrappers so the message modules can compose these
 * without circular dependencies.
 */
import { Schema, Struct } from 'effect';
import { PlanRouteSchema, ReasoningEffortSchema } from '@texra-ai/llm';
import { ModelAvailabilityKindSchema } from '@texra-ai/worldline/schemas';

/**
 * Resolved per-model access. Computed once by `modelOptionsFor` and
 * shared verbatim across hosts (CLI picker, extension Models tab) so
 * availability and routing are never re-derived at render time: the kind,
 * why it cannot run and the subscription that pays are the whole verdict,
 * and `MODEL_AVAILABILITY_STATUS` reads the kind.
 */
export const ModelAvailabilityFieldsSchema = Schema.Struct({
  availability: ModelAvailabilityKindSchema,
  /** Why it cannot run now, worded as a run would fail; absent when it can. */
  unavailableReason: Schema.optional(Schema.String),
  usageRoute: Schema.optional(PlanRouteSchema),
  /** Effective request route for a model that can use multiple backends. */
  routeLabel: Schema.optional(Schema.String),
});
/** A model picker row: the opaque `value` sent back to the host, the
 *  `label` shown, and what the row says about the model. */
export const ModelOptionDataSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
  provider: Schema.optional(Schema.String),
  context: Schema.optional(Schema.String),
  cost: Schema.optional(Schema.String),
  hint: Schema.optional(Schema.String),
  /** Current reasoning setting, including default or fixed-mode context. */
  reasoning: Schema.optional(Schema.String),
  /** The reasoning levels the model's route can carry, low to high, where
   *  it offers a choice, and the one a run sends now. `persistent`: the
   *  model can also run persistent reasoning in place of a level. */
  efforts: Schema.optional(
    Schema.Struct({
      levels: Schema.Array(ReasoningEffortSchema),
      sent: Schema.optional(ReasoningEffortSchema),
      fallback: Schema.optional(ReasoningEffortSchema),
      persistent: Schema.optional(Schema.Boolean),
      /** Some CLIs give each level a distinct model id. */
      variants: Schema.optional(
        Schema.Array(
          Schema.Struct({
            level: ReasoningEffortSchema,
            value: Schema.String,
          }),
        ),
      ),
    }),
  ),
  ...ModelAvailabilityFieldsSchema.fields,
});
export type ModelOptionData = typeof ModelOptionDataSchema.Type;

/** A CLI uses its own credentials, independent of TeXRA's model access. */
export const AgentModelOptionSchema = ModelOptionDataSchema.mapFields(
  Struct.pick(['value', 'label', 'efforts']),
);
export type AgentModelOption = typeof AgentModelOptionSchema.Type;

/** Native rows carry TeXRA's availability and billing facts; coding-agent
 * rows omit them. */
export const isModelOptionData = (
  row: AgentModelOption,
): row is ModelOptionData => 'availability' in row;

/**
 * One coding-agent CLI found on this machine: a plugin that runs an external
 * agent a new task can start, whose availability probe found its CLI.
 */
export const CliAgentSchema = Schema.Struct({
  /** The plugin's id, e.g. `claude-code`. */
  id: Schema.String,
  /** The plugin's name, as the Plugins page lists it. */
  name: Schema.String,
  /** Where the probe found the CLI and, when the plugin reports it, where
   *  its sign-in comes from. */
  detail: Schema.String,
  /** Whether the plugin is switched on; a task cannot run on its agent
   *  while it is off. */
  enabled: Schema.Boolean,
});
export type CliAgent = typeof CliAgentSchema.Type;
