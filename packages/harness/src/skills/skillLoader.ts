import * as path from 'node:path';

import { Effect, FileSystem, Predicate, Result, Schema } from 'effect';

import { readFrontmatter } from '@common/parsing/frontmatterFence';
import { SKILL_FILE_NAME, SkillNameSchema } from '@shared/schemas';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { readNormalizedFile } from '@utils/files/fsDurability';
import { collapseWhitespace, headingText } from '@utils/text/stringUtils';
import { headExcerpt } from '@utils/text/excerpt';

const SKILL_DESCRIPTION_MAX_LENGTH = 1024;

/** One skill as discovery read it from its file. */
export interface Skill {
  /** Its file's name, or `<plugin>:<name>` once discovery qualifies an
   *  installed plugin's. */
  readonly name: string;
  /** Collapsed and non-empty; a long one is cut to
   *  {@link SKILL_DESCRIPTION_MAX_LENGTH} characters and says so. */
  readonly description: string;
  /** Its instructions, trimmed and non-empty. */
  readonly body: string;
  /** Its file; its relative references resolve against the file's
   *  directory. */
  readonly path: string;
}

/** `error`: a skill or a source that could not be read or loaded;
 *  `warning`: one loaded or skipped with something worth fixing. */
export type SkillIssueSeverity = 'error' | 'warning';

/**
 * `source_error` is a required skill source that is missing, not the expected
 * kind, or unreadable (the CLI's usage exit). Every other issue says what it is
 * in its message.
 */
export type SkillIssueCode = 'source_error';

/** A problem skill discovery found: its message, and the path it concerns
 *  when it names one. */
export interface SkillLoadIssue {
  severity: SkillIssueSeverity;
  code?: SkillIssueCode;
  message: string;
  path?: string;
}

interface LoadedSkill {
  skill?: Skill;
  errors: SkillLoadIssue[];
}

export function issue(
  severity: SkillIssueSeverity,
  message: string,
  options: { path?: string; code?: SkillIssueCode },
): SkillLoadIssue {
  return { severity, message, ...options };
}

/** The skill a file's name, description and body make, or why they make
 *  none. */
function skillFrom(
  file: string,
  directoryName: string,
  raw: { readonly name?: unknown; readonly description?: unknown },
  body: string,
): LoadedSkill {
  const errors: SkillLoadIssue[] = [];
  const report = (severity: SkillIssueSeverity, message: string) =>
    errors.push(issue(severity, message, { path: file }));
  const nameOf = Schema.decodeUnknownResult(SkillNameSchema);
  const given = typeof raw.name === 'string';
  let name = nameOf(given ? raw.name : directoryName);
  if (Result.isFailure(name)) {
    if (raw.name !== undefined)
      report('warning', `Ignoring invalid skill name: ${name.failure.message}`);
    name = nameOf(directoryName);
    if (Result.isFailure(name)) {
      report(
        'error',
        `Directory name cannot be used as a skill name: ${name.failure.message}`,
      );
      return { errors };
    }
  } else if (given && name.success !== directoryName)
    report(
      'warning',
      `Skill name "${name.success}" does not match directory "${directoryName}"`,
    );
  let description =
    typeof raw.description === 'string'
      ? collapseWhitespace(raw.description)
      : '';
  if (!description) {
    report('error', 'Skill description is required');
    return { errors };
  }
  if (description.length > SKILL_DESCRIPTION_MAX_LENGTH) {
    report(
      'warning',
      `Skill description exceeds ${SKILL_DESCRIPTION_MAX_LENGTH} characters and was truncated`,
    );
    description = headExcerpt(description, SKILL_DESCRIPTION_MAX_LENGTH);
  }
  return {
    skill: { name: name.success, description, body, path: file },
    errors,
  };
}

/**
 * Read one plugin command (`commands/<name>.md`, a Claude Code slash command)
 * as the skill its file name names, described by its frontmatter, else by its
 * first line of text. Never fails, like {@link loadSkillDirectory}; a file that
 * cannot be read is a `source_error` when the source is `required`.
 */
export function loadCommandFile(
  file: string,
  required: boolean,
): Effect.Effect<LoadedSkill, never, FileSystem.FileSystem> {
  return FileSystem.FileSystem.use((fs) => readNormalizedFile(fs, file)).pipe(
    Effect.map((content): LoadedSkill => {
      const read = readFrontmatter(content);
      const parsed = read.kind === 'ok' ? read.frontmatter : undefined;
      const frontmatter =
        parsed !== undefined &&
        Result.isSuccess(parsed) &&
        Predicate.isObject(parsed.success)
          ? parsed.success
          : {};
      const body = read.kind === 'ok' ? read.body : content.trim();
      if (!body)
        return {
          errors: [issue('error', 'Command file is empty', { path: file })],
        };
      const firstLine = body
        .split('\n')
        .map((line) => (headingText(line) ?? line).trim())
        .find(Boolean);
      const loaded = skillFrom(
        file,
        path.basename(file, '.md'),
        { description: frontmatter.description ?? firstLine },
        body,
      );
      if (parsed !== undefined && Result.isFailure(parsed))
        loaded.errors.push(
          issue(
            'warning',
            `Ignoring the command's frontmatter: ${parsed.failure.message}`,
            { path: file },
          ),
        );
      return loaded;
    }),
    Effect.orElseSucceed((err): LoadedSkill => ({
      errors: [
        issue('error', toErrorMessage(err), {
          path: file,
          ...(required && { code: 'source_error' }),
        }),
      ],
    })),
  );
}

/**
 * Read and parse one skill package. Never fails: a missing or malformed
 * `SKILL.md` answers with the issues, so one bad directory cannot abort a scan.
 */
export function loadSkillDirectory(
  skillDir: string,
): Effect.Effect<LoadedSkill, never, FileSystem.FileSystem> {
  const skillPath = path.join(skillDir, SKILL_FILE_NAME);
  const failed = (message: string): LoadedSkill => ({
    errors: [issue('error', message, { path: skillPath })],
  });
  return FileSystem.FileSystem.use((fs) =>
    readNormalizedFile(fs, skillPath),
  ).pipe(
    Effect.map((content): LoadedSkill => {
      const read = readFrontmatter(content);
      if (read.kind === 'no-opening-fence')
        return failed('SKILL.md must start with YAML frontmatter');
      if (read.kind === 'no-closing-fence')
        return failed('SKILL.md frontmatter is missing a closing delimiter');
      if (!read.body) return failed('SKILL.md body must be non-empty');
      if (Result.isFailure(read.frontmatter))
        return failed(
          `Invalid SKILL.md frontmatter: ${read.frontmatter.failure.message}`,
        );
      const frontmatter = read.frontmatter.success;
      return Predicate.isObject(frontmatter)
        ? skillFrom(skillPath, path.basename(skillDir), frontmatter, read.body)
        : failed('SKILL.md frontmatter must be a YAML object');
    }),
    Effect.orElseSucceed((err) => failed(toErrorMessage(err))),
  );
}
