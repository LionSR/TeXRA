/** Shared canonical configuration schema for runtime and persisted events. */
import { Schema, Struct } from 'effect';
import { decodingDefault } from './schemaDefaults.js';

import { ActivatedSkillsSchema } from './activeSkills';
import { FileFieldsSchema } from './fileFields';
import { Sha256Schema } from './identifiers';
import { PositiveIntSchema } from './nonNegativeInt';

/** Where the user wrote a message. The link opens the original when available. */
export const MessageSourceSchema = Schema.Struct({
  service: Schema.NonEmptyString,
  /** A stable delivery key. Each addressed follow-up gets its own turn
   *  so a service can match the reply and safely retry the delivery. */
  deliveryId: Schema.optional(Schema.NonEmptyString),
  place: Schema.NonEmptyString,
  workspace: Schema.NonEmptyString,
  /** Quoted messages for the model. The transcript shows the user's own words. */
  context: Schema.optional(Schema.NonEmptyString),
  url: Schema.optional(
    Schema.String.check(Schema.isPattern(/^https:\/\/[^\s]+$/)),
  ),
});

/** A run's launch configuration, as its `run.config` row records it. */
export const AgentConfigSchema = FileFieldsSchema.mapFields(
  Struct.assign({
    /** The run's display name: what its card, the listings and its run
     *  directory show. The launch names it; nothing resolves it. */
    label: Schema.String,
    /** The run's own system text, before what the harness appends (project
     *  instructions, memories, plugin sections). */
    system: decodingDefault(Schema.String, ''),
    /** The tools the run declares, by name; `mcp__<server>__*` is every
     *  tool that server lists. A run that declares none writes text only. */
    tools: decodingDefault(Schema.Array(Schema.NonEmptyString), []),
    /**
     * Which tools join the ones the run declares, decided by its launch.
     * Absent: a top-level run is offered the plugins' injected tools and the
     * installed plugins' tools, a child the injected tools only.
     * `declared`: none join (an installed plugin's agent that names its
     * tools gets exactly those). `topLevel`: both join wherever it runs (a
     * `self()` child, which runs as its caller; an installed plugin's agent
     * that names no tools, which inherits them as a Claude Code subagent
     * does). A script's run and a run that declares no tools are offered no
     * injected tool either way.
     */
    toolScope: Schema.optional(Schema.Literals(['declared', 'topLevel'])),
    model: Schema.String,
    instruction: decodingDefault(Schema.String, ''),
    /** Optional user-facing text for logs when instruction contains hidden context. */
    displayInstruction: Schema.optional(Schema.String),
    /** The service that delivered the opening message, when external. */
    messageSource: Schema.optional(MessageSourceSchema),
    /**
     * The skills the user activated for `instruction`, which stays as typed:
     * the run's first message leads with their activation blocks, and its
     * opening records them. A child or a script run takes none.
     */
    skills: decodingDefault(ActivatedSkillsSchema, []),
    /** Working directory override for subagent tool calls (e.g. a git worktree). */
    workingDirectory: Schema.optional(Schema.String),
    /**
     * JSON Schema (a plain object) describing a structured output the agent must
     * submit through the synthetic `submit_output` terminal tool. Serializable by
     * design: a live schema or ITool must never travel through config. Absent
     * for ordinary runs.
     */
    outputSchema: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
    /**
     * What a run does instead of asking its model: it opens with one
     * `script` call as its one response and ends when that call does. A
     * script a parent sent to the background, or a plugin's program. Absent
     * for every other run.
     */
    script: Schema.optional(
      Schema.Union([
        /** The parent's model wrote it and sent it to the background; the run
         *  is that script, and its `subagent` calls propose themselves. */
        Schema.Struct({
          kind: Schema.Literal('background'),
          code: Schema.NonEmptyString,
          /** The text the script reads as `inputs`, when it was given any. */
          inputs: Schema.optional(Schema.Record(Schema.String, Schema.String)),
          title: Schema.NonEmptyString,
          /** The tools the run offers the script, by name. */
          tools: Schema.Array(Schema.NonEmptyString),
          /** The script's wall-clock limit, when it set one. */
          timeoutMs: Schema.optional(PositiveIntSchema),
        }),
        /** A plugin's program, by the name of the module that declares it
         *  (`Plugin.scriptModules`): the run's script imports that module and
         *  calls its default export with `args` and the run's instruction
         *  and files. The module's header lists
         *  its tools, and its `subagent` calls were approved with its launch. */
        Schema.Struct({
          kind: Schema.Literal('program'),
          name: Schema.NonEmptyString,
          args: Schema.Record(Schema.String, Schema.Json),
          /** The revision of the modules the run's script must run with
           *  (`moduleRevision`) for an installed program a step launches or
           *  a call that can reuse its result. A mismatch fails the run
           *  before the script starts. */
          revision: Schema.optional(Sha256Schema),
        }),
      ]),
    ),
  }),
);

/** What a run is: its system text, its tools, its model and its label,
 *  recorded on its `run.config` so a resume reads nothing else. */
export type AgentConfig = typeof AgentConfigSchema.Type;

/** Partial agent configuration accepted before launch-time normalization. */
export type AgentConfigPayload = Partial<AgentConfig> &
  Pick<AgentConfig, 'label' | 'model'>;
