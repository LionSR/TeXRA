/**
 * The facts a run's rows carry beside its messages: its input (system text,
 * activated skills) and what it is bound to.
 * Host-neutral so the run history (`runHistoryEvent.ts`) composes them without reaching the agent
 * layer; the agent modules import them back. The facts read back from those
 * rows are `session/runFacts.ts`.
 */
import { Schema, Struct } from 'effect';
import { BACKEND_PROTOCOLS } from '@texra-ai/llm';

import { ActivatedSkillsSchema } from './activeSkills';
import { Sha256Schema } from './identifiers';

// ---------------------------------------------------------- model backend

/**
 * Who serves a run's conversation: the model's own provider, one of llm's
 * backends (`BACKEND_PROTOCOLS`, whose plugin names the protocol). A run
 * keeps its backend: a resume or a model switch rebinds it, whatever the
 * subscription preferences say now.
 */
export const ModelBackendSchema = Schema.Literals(
  Struct.keys(BACKEND_PROTOCOLS),
);
/** Who serves a run's conversation ({@link ModelBackendSchema}). */
export type ModelBackend = typeof ModelBackendSchema.Type;
/** Whether a provider id, or a stored backend name, is one this build serves. */
export const isModelBackend = Schema.is(ModelBackendSchema);

// ------------------------------------------------------------ run input

/**
 * What a run's turns answer besides their messages, recorded on the row that
 * changes it: a fresh run's opening `append`, a delivery's `append`, or a
 * fork's seeding `context.edit`. The run state keeps the latest value of each
 * field (`RunState.input`); a row names only what it changes.
 */
export const RunInputSchema = Schema.Struct({
  /** The address of the run's system text, before what each step adds
   *  (`OpenStep.sections`): a `context.blob` of the run. */
  system: Schema.optional(Sha256Schema),
  /** The names of the skills the run's user activated: each step resolves
   *  them against its own catalog, and grants one while its plugin, if any,
   *  still contributes. */
  activated: Schema.optional(ActivatedSkillsSchema),
});
/** What a run's turns answer besides their messages ({@link RunInputSchema}). */
export type RunInput = typeof RunInputSchema.Type;

/**
 * What a run is bound to beyond its model id, recorded on its `run.config`
 * once it binds: the backend a resume or a switch rebinds on, whatever the
 * provider preferences say by then.
 *
 * `backend` reads as written: a row naming a provider this build no longer
 * has still decodes, so its run stays readable, and the run's next bind
 * refuses it by name (`decideRoute`). What a bind writes is a
 * {@link ModelBackend}.
 */
export const RunBindingSchema = Schema.Struct({
  backend: Schema.NonEmptyString,
});
/** What a run is bound to beyond its model id ({@link RunBindingSchema}). */
export type RunBinding = typeof RunBindingSchema.Type;
