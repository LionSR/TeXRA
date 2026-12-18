// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Predicate, Result, Schema } from 'effect';

// Local imports - common
import { readFrontmatter } from '@common/parsing/frontmatterFence';
import { SKILL_FILE_NAME, SkillNameSchema } from '@shared/schemas';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { readNormalizedFile } from '@utils/files/fsDurability';
import { collapseWhitespace, headingText } from '@utils/text/stringUtils';

import { appendHead } from '@utils/text/appendTail';

const SKILL_DESCRIPTION_MAX_LENGTH = 1024;

/** One skill as discovery read it from its file. */
export interface Skill {
  /** Its file's name, or `<plugin>:<name>` once discovery qualifies an
   *  installed plugin's. */
  readonly name: string;
  /** Collapsed, non-empty and at most {@link SKILL_DESCRIPTION_MAX_LENGTH}
   *  characters (`normalizeSkillDescription`). */
  readonly description: string;
  /** Its instructions, trimmed and non-empty. */
  readonly body: string;
  /** Its file; its relative references resolve against the file's
   *  directory. */
  readonly path: string;
}

/**
 * Extract strict YAML frontmatter from a SKILL.md file.
 *
 * Both delimiters must be `---` on their own line. The returned body is
 * trimmed because an empty skill body is not useful to the runtime.
 * A malformed file answers the sentence that says what is wrong with it.
 */
function extractFrontmatter(
  content: string,
): Result.Result<{ frontmatter: unknown; body: string }, string> {
  const read = readFrontmatter(content);
  if (read.kind === 'no-opening-fence') {
    return Result.fail('SKILL.md must start with YAML frontmatter');
  }
  if (read.kind === 'no-closing-fence') {
    return Result.fail('SKILL.md frontmatter is missing a closing delimiter');
  }
  if (!read.body) return Result.fail('SKILL.md body must be non-empty');
  if (Result.isFailure(read.frontmatter)) {
    return Result.fail(
      `Invalid SKILL.md frontmatter: ${read.frontmatter.failure.message}`,
    );
  }

  return Result.succeed({
    frontmatter: read.frontmatter.success,
    body: read.body,
  });
}

/** `error`: a skill or a source that could not be read or loaded;
 *  `warning`: one loaded or skipped with something worth fixing. */
export type SkillIssueSeverity = 'error' | 'warning';

/**
 * What a reader branches on, where it does: `source_error` is a skill source
 * that is missing, not the expected kind, or unreadable (the CLI's usage
 * exit); `read_error` is a directory or file that could not be read, which
 * becomes a `source_error` when it is a required source's own path. Every
 * other issue says what it is in its message.
 */
export type SkillIssueCode = 'source_error' | 'read_error';

/** A problem skill discovery found: its message, and the skill or path
 *  it concerns when it names one. */
export interface SkillLoadIssue {
  severity: SkillIssueSeverity;
  code?: SkillIssueCode;
  message: string;
  path?: string;
  name?: string;
}

interface LoadedSkill {
  skill?: Skill;
  errors: SkillLoadIssue[];
}

export function issue(
  severity: SkillIssueSeverity,
  message: string,
  options: { path?: string; name?: string; code?: SkillIssueCode } = {},
): SkillLoadIssue {
  return { severity, message, ...options };
}

function normalizeSkillName(
  rawName: unknown,
  directoryName: string,
  skillPath: string,
): { name?: string; errors: SkillLoadIssue[] } {
  const errors: SkillLoadIssue[] = [];
  const candidate = typeof rawName === 'string' ? rawName : directoryName;
  const parsed = Schema.decodeUnknownResult(SkillNameSchema)(candidate);

  if (Result.isSuccess(parsed)) {
    const name = parsed.success;
    if (typeof rawName === 'string' && name !== directoryName) {
      errors.push(
        issue(
          'warning',
          `Skill name "${name}" does not match directory "${directoryName}"`,
          { path: skillPath, name },
        ),
      );
    }
    return { name, errors };
  }

  if (rawName !== undefined) {
    errors.push(
      issue(
        'warning',
        `Ignoring invalid skill name: ${parsed.failure.message}`,
        { path: skillPath },
      ),
    );
  }

  const fallback = Schema.decodeUnknownResult(SkillNameSchema)(directoryName);
  if (Result.isSuccess(fallback)) {
    return { name: fallback.success, errors };
  }

  errors.push(
    issue(
      'error',
      `Directory name cannot be used as a skill name: ${fallback.failure.message}`,
      { path: skillPath },
    ),
  );
  return { errors };
}

function normalizeSkillDescription(
  rawDescription: unknown,
  skillPath: string,
  name: string,
): { description?: string; errors: SkillLoadIssue[] } {
  const errors: SkillLoadIssue[] = [];
  const description =
    typeof rawDescription === 'string'
      ? collapseWhitespace(rawDescription)
      : '';

  if (!description) {
    errors.push(
      issue('error', 'Skill description is required', {
        path: skillPath,
        name,
      }),
    );
    return { errors };
  }

  if (description.length > SKILL_DESCRIPTION_MAX_LENGTH) {
    errors.push(
      issue(
        'warning',
        `Skill description exceeds ${SKILL_DESCRIPTION_MAX_LENGTH} characters and was truncated`,
        { path: skillPath, name },
      ),
    );
    return {
      description: appendHead('', description, SKILL_DESCRIPTION_MAX_LENGTH),
      errors,
    };
  }

  return { description, errors };
}

/**
 * Read one plugin command (`commands/<name>.md`, a Claude Code slash command)
 * as the skill its file name names: its frontmatter, when it has one, may
 * give a description, and otherwise its first line of text does. Never
 * fails, like {@link loadSkillDirectory}.
 */
export function loadCommandFile(
  file: string,
): Effect.Effect<LoadedSkill, never, FileSystem.FileSystem> {
  const directoryName = path.basename(file, '.md');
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
      const nameResult = normalizeSkillName(undefined, directoryName, file);
      if (!nameResult.name) return { errors: nameResult.errors };
      if (!body)
        return {
          errors: [
            issue('error', 'Command file is empty', {
              path: file,
              name: nameResult.name,
            }),
          ],
        };
      const firstLine = body
        .split('\n')
        .map((line) => (headingText(line) ?? line).trim())
        .find(Boolean);
      const descriptionResult = normalizeSkillDescription(
        frontmatter.description ?? firstLine,
        file,
        nameResult.name,
      );
      const errors = [...nameResult.errors, ...descriptionResult.errors];
      if (parsed !== undefined && Result.isFailure(parsed))
        errors.push(
          issue(
            'warning',
            `Ignoring the command's frontmatter: ${parsed.failure.message}`,
            { path: file, name: nameResult.name },
          ),
        );
      if (!descriptionResult.description) return { errors };
      return {
        skill: {
          name: nameResult.name,
          description: descriptionResult.description,
          body,
          path: file,
        },
        errors,
      };
    }),
    Effect.orElseSucceed((err): LoadedSkill => ({
      errors: [
        issue('error', toErrorMessage(err), { path: file, code: 'read_error' }),
      ],
    })),
  );
}

/**
 * Read and parse one skill package. Never fails: a missing or malformed
 * `SKILL.md` answers with the issue list the caller reports, so one bad
 * directory cannot abort a scan.
 */
export function loadSkillDirectory(
  skillDir: string,
): Effect.Effect<LoadedSkill, never, FileSystem.FileSystem> {
  const skillPath = path.join(skillDir, SKILL_FILE_NAME);

  return FileSystem.FileSystem.use((fs) =>
    readNormalizedFile(fs, skillPath),
  ).pipe(
    Effect.map((content): LoadedSkill => {
      const extracted = extractFrontmatter(content);
      if (Result.isFailure(extracted)) {
        return {
          errors: [issue('error', extracted.failure, { path: skillPath })],
        };
      }
      const { frontmatter, body } = extracted.success;
      if (!Predicate.isObject(frontmatter)) {
        return {
          errors: [
            issue('error', 'SKILL.md frontmatter must be a YAML object', {
              path: skillPath,
            }),
          ],
        };
      }

      const nameResult = normalizeSkillName(
        frontmatter.name,
        path.basename(skillDir),
        skillPath,
      );
      const errors = [...nameResult.errors];
      if (!nameResult.name) return { errors };

      const descriptionResult = normalizeSkillDescription(
        frontmatter.description,
        skillPath,
        nameResult.name,
      );
      errors.push(...descriptionResult.errors);
      if (!descriptionResult.description) {
        return { errors };
      }

      return {
        skill: {
          name: nameResult.name,
          description: descriptionResult.description,
          body,
          path: skillPath,
        },
        errors,
      };
    }),
    Effect.catch((err) =>
      Effect.succeed<LoadedSkill>({
        errors: [
          issue('error', toErrorMessage(err), {
            path: skillPath,
          }),
        ],
      }),
    ),
  );
}
