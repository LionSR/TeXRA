/**
 * The payload of a run history's `tools.offered` row (`sessionEvent.ts`):
 * what one step of a run offered the model and each tool's identity; and
 * the `context.blob` row, the one store of the model-facing content those
 * rows, accepted operations and direct answers name by digest.
 */
import { Schema } from 'effect';

import { Sha256Schema } from './identifiers';

/* ---------------------------------------------------------- tools.offered */

/** The `plugin` and `revision` an offered tool records when only its run
 *  holds it (the caller's run tools, the structured-output terminal tool):
 *  reserved, so the plugin table refuses a plugin with this id. */
export const RUN_TOOLS_PLUGIN = 'run';

/** One offered tool and its identity: a call to it runs only while the tool
 *  the run would dispatch still has this name, digest, plugin and revision. */
const OfferedToolSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  /** sha256 over the canonical JSON of the name and input schema, every
   *  description left out: the identity a call is checked against. */
  digest: Sha256Schema,
  /** The address of the declaration the step's requests send (name,
   *  description and input schema, annotations included), stored as a
   *  `context.blob`. A change records a new offered set; it is not part of
   *  the identity, so it rejects no call. */
  shown: Sha256Schema,
  /** The contributing plugin; {@link RUN_TOOLS_PLUGIN} for a tool only this
   *  run holds. */
  plugin: Schema.NonEmptyString,
  revision: Schema.NonEmptyString,
  /** Whether the step's requests send the model this declaration. False
   *  for a script's own function (`self`), and, when the step offers
   *  `script`, for every tool but `script` and the run's own: the model
   *  reaches it from inside a script alone. Not part of the identity. */
  sent: Schema.Boolean,
});
export type OfferedTool = typeof OfferedToolSchema.Type;

/**
 * The tools a step offers, in offer order, the plugins whose prompt
 * contributions shape its requests' system text, and that text: the whole
 * set, appended at the step whenever it differs from the one the run's
 * previous step recorded. The latest one is what the run was last offered,
 * which a resume and every call are checked against.
 */
export const ToolsOfferedPayloadSchema = Schema.Struct({
  tools: Schema.Array(OfferedToolSchema),
  /** The names of the skills the step lists, in listing order. */
  skills: Schema.Array(Schema.NonEmptyString),
  /** The address of the system text the run's requests send: its base text
   *  with every section as the step that opened the run's context rendered
   *  them, frozen until a compaction opens it again. Null when it sends
   *  none. */
  system: Schema.NullOr(Sha256Schema),
  /** The address of the context the model has been told, its sections by
   *  name and its tools' names (`PromptSectionsSchema`): what a later step
   *  appends to the history as a system message is the change from it. */
  context: Sha256Schema,
  /** The modules a `script` of the step may import, each source's address
   *  by specifier (`builtIn:<name>`), stored as a `context.blob`: a resumed
   *  step held to this record offers these. Empty when the step offers no
   *  script. */
  modules: Schema.Record(Schema.String, Sha256Schema),
});

/**
 * What the run's `subagent` tool can launch: the installed plugins' agents and
 * the models available for delegation (null when they could not be read).
 */
const DelegationTargetsSchema = Schema.Struct({
  agents: Schema.Array(
    Schema.Struct({
      name: Schema.NonEmptyString,
      description: Schema.String,
      tools: Schema.Array(Schema.String),
    }),
  ),
  models: Schema.NullOr(Schema.Array(Schema.String)),
});
export type DelegationTargets = typeof DelegationTargetsSchema.Type;

/** The context a run's model has been told, including the lists that
 *  first appear in the frozen script declaration. A module's source is
 *  pinned separately, even when its listing did not change. */
export const PromptSectionsSchema = Schema.Struct({
  sections: Schema.Record(Schema.String, Schema.String),
  tools: Schema.Array(Schema.String),
  script: Schema.optionalKey(
    Schema.Struct({
      modules: Schema.Array(Schema.String),
      programs: Schema.Array(
        Schema.Struct({ name: Schema.String, description: Schema.String }),
      ),
    }),
  ),
  delegation: Schema.optional(DelegationTargetsSchema),
});
export type PromptSections = typeof PromptSectionsSchema.Type;

/**
 * One piece of model-facing content: a tool declaration, a system text,
 * the agent a request ran as (its label, system text and tools) or a
 * request's recorded context. Stored once
 * per run, before the first row that names its digest, and removed only
 * with the run.
 */
export const ContextBlobSchema = Schema.Struct({
  digest: Sha256Schema,
  value: Schema.Json,
});

/** Whether two offered tools are the same tool: a call made to one may run
 *  as the other. The shown digest and `sent` are left out. */
export const sameIdentity = (
  a: Omit<OfferedTool, 'shown' | 'sent'>,
  b: Omit<OfferedTool, 'shown' | 'sent'>,
): boolean =>
  a.name === b.name &&
  a.digest === b.digest &&
  a.plugin === b.plugin &&
  a.revision === b.revision;
