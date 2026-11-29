import { Schema } from 'effect';

import { ActiveSkillSourceScopeSchema } from './activeSkills';
import { QualifiedSkillNameSchema } from './skillName';

/** One discovered skill projected for host settings displays. */
export const SkillDisplayItemSchema = Schema.Struct({
  name: QualifiedSkillNameSchema,
  description: Schema.String,
  scope: ActiveSkillSourceScopeSchema,
  label: Schema.String,
  path: Schema.String,
  /** Whether agents get it: its own switch, with its source's and its
   *  plugin's. */
  enabled: Schema.Boolean,
  /** Whether its source or its plugin is switched off, so its own switch
   *  changes nothing until that one is back on. */
  locked: Schema.Boolean,
});

export type SkillDisplayItem = typeof SkillDisplayItemSchema.Type;

/** Discovery problem safe to carry to settings UIs. */
export const SkillDisplayIssueSchema = Schema.Struct({
  message: Schema.String,
  path: Schema.optional(Schema.String),
});

export type SkillDisplayIssue = typeof SkillDisplayIssueSchema.Type;
