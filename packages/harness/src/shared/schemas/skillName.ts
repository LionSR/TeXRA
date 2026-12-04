// Third-party imports
import { Result, Schema, SchemaGetter } from 'effect';

// Local imports
import { collapseWhitespace } from '@utils/text/stringUtils';

const SKILL_NAME_MAX_LENGTH = 64;

/** The file that makes a directory a skill: its frontmatter and body. */
export const SKILL_FILE_NAME = 'SKILL.md';

/** Canonical grammar for discovered and persisted skill names. */
export const SkillNameSchema = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.transform(collapseWhitespace),
    encode: SchemaGetter.passthrough(),
  }),
)
  .check(Schema.isNonEmpty({ message: 'Skill name is required' }))
  .check(
    Schema.isMaxLength(SKILL_NAME_MAX_LENGTH, {
      message: `Skill name must be at most ${SKILL_NAME_MAX_LENGTH} characters`,
    }),
  )
  .check(
    Schema.isPattern(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/, {
      message:
        'Skill name must contain only lowercase letters, digits, and hyphens',
    }),
  )
  .check(
    Schema.makeFilter((name) => !name.includes('--'), {
      message: 'Skill name must not contain repeated hyphens',
    }),
  );

/**
 * The name of what an installed plugin contributes (a skill, a command, an
 * agent, a program) as everything outside the plugin starts or shows it:
 * `<plugin>:<name>`. An agent's own program takes the same form under the
 * reserved prefix `own`.
 */
export const qualifiedName = (plugin: string, name: string): string =>
  `${plugin}:${name}`;

/** The plugin and the plugin's own name of a {@link qualifiedName}, split at
 *  its first colon; `undefined` for a name with no colon. */
export const splitQualifiedName = (
  qualified: string,
): { readonly plugin: string; readonly name: string } | undefined => {
  const colon = qualified.indexOf(':');
  return colon === -1
    ? undefined
    : { plugin: qualified.slice(0, colon), name: qualified.slice(colon + 1) };
};

const isSkillName = (part: string): boolean => {
  const name = Schema.decodeUnknownResult(SkillNameSchema)(part);
  return Result.isSuccess(name) && name.success === part;
};

/**
 * A skill's name as the catalog, the switches and the transcript carry it:
 * a bare name, or a {@link qualifiedName} for a skill or command an
 * installed plugin contributes, each part a skill name (so a second colon
 * fails). A skill's own frontmatter takes the bare grammar only, so no skill
 * names itself into a plugin's namespace.
 */
export const QualifiedSkillNameSchema = Schema.String.check(
  Schema.makeFilter(
    (name) => {
      const split = splitQualifiedName(name);
      return split === undefined
        ? isSkillName(name)
        : isSkillName(split.plugin) && isSkillName(split.name);
    },
    { message: 'Skill name must be a skill name, or <plugin>:<skill name>' },
  ),
);
