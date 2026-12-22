/**
 * One installed plugin as the Plugins page lists it. Its actions are
 * procedures of `SettingsRpcs` and run the same code `texra plugin` runs,
 * over the same install record.
 */
// Third-party imports
import { Schema } from 'effect';

import { SkillNameSchema } from '@texra-ai/worldline/schemas';

/** What the install record says of a plugin, read or not. */
const recorded = {
  name: SkillNameSchema,
  source: Schema.String,
  commit: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  enabled: Schema.Boolean,
};

/** One installed plugin as the Plugins page lists it: read now, with what
 *  it carries and its trust, or unreadable, with why. */
export const PluginListItemSchema = Schema.Union([
  Schema.Struct({
    ...recorded,
    /** Whether the user trusts it as it is now; enabled and untrusted, it
     *  loads nothing until it is reviewed again. */
    trusted: Schema.Boolean,
    /** Code components TeXRA does not run (LSP servers), which keep it
     *  from being enabled. */
    code: Schema.Array(Schema.String),
    skillCount: Schema.Number,
    commandCount: Schema.Number,
    agentCount: Schema.Number,
    /** The programs it carries, by the name each is started by. */
    programs: Schema.Array(Schema.String),
    mcpServers: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    ...recorded,
    /** Why it cannot be read now. */
    problem: Schema.String,
  }),
]);
