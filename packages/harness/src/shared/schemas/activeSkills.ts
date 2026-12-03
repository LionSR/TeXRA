import { Schema } from 'effect';

import { QualifiedSkillNameSchema } from './skillName';

/** The most skills a run keeps activated; a newer activation displaces the
 *  oldest. */
export const ACTIVATED_SKILLS_MAX = 20;

/** The skills a user activates, by qualified name: what a start or a
 *  message names and what a run records, at most `ACTIVATED_SKILLS_MAX`. */
export const ActivatedSkillsSchema = Schema.Array(
  QualifiedSkillNameSchema,
).check(Schema.isMaxLength(ACTIVATED_SKILLS_MAX));

/** Canonical skill-source scope vocabulary, shared with the skills loader
 *  and the persisted disabled-source setting, so
 *  a scope added here is representable everywhere. */
export const ActiveSkillSourceScopeSchema = Schema.Literals([
  'bundled',
  'user',
  'project',
  'interop',
  'custom',
]);

/** Where a skill was found: bundled, the user's, the project's, another
 *  agent tool's folder, or a custom root. */
export type ActiveSkillSourceScope =
  (typeof ActiveSkillSourceScopeSchema)['Type'];
