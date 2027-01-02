import * as path from 'node:path';

import { Context, Effect, FileSystem, Order } from 'effect';
import { LRUCache } from 'lru-cache';

import {
  qualifiedName,
  SKILL_FILE_NAME,
  type ActiveSkillSourceScope,
} from '@shared/schemas';
import { fileVersion } from '@utils/files/fileVersion';
import { meansAbsent } from '@utils/files/fsEntryExists';

import {
  type Skill,
  type SkillLoadIssue,
  issue,
  loadCommandFile,
  loadSkillDirectory,
} from './skillLoader';

interface DiscoveredSkill {
  skill: Skill;
  /** Canonical `SKILL.md` path, resolved while the skill was discovered. */
  realPath: string;
  /** The skill's directory name under its root, the scan's sort key. */
  entryName: string;
}

/** One skill file as a scan read it: the skill, unless it makes none. */
interface ScannedFile {
  readonly found: DiscoveredSkill | undefined;
  readonly errors: readonly SkillLoadIssue[];
}

interface SkillRootScan {
  skills: DiscoveredSkill[];
  errors: SkillLoadIssue[];
}

export interface SkillSource {
  readonly scope: ActiveSkillSourceScope;
  readonly path: string;
  /** What a listing shows the source as. */
  readonly label: string;
  readonly required?: boolean;
  /** The plugin that ships these skills, absent for a core source. */
  readonly plugin?: SkillSourcePlugin;
}

/**
 * A tool plugin, whose switch (by `id`) gates its skills, or an installed
 * plugin, whose skills are named `<name>:<skill>` and whose switch is
 * `plugin:<name>`; its source may be one command file (`command`).
 */
type SkillSourcePlugin =
  | { readonly kind: 'tool'; readonly id: string }
  | {
      readonly kind: 'installed';
      readonly name: string;
      readonly command: boolean;
    };

/** Whether `source.path` is one plugin command file, not a skill root. */
const isCommandFile = ({ plugin }: SkillSource): boolean =>
  plugin?.kind === 'installed' && plugin.command;

/**
 * One precedence tier of sources. A tier takes its roots' skills in root order;
 * a `pooled` tier orders all of them by directory name, as one root holding
 * them all would.
 */
export interface SkillSourceTier {
  readonly pooled?: boolean;
  readonly sources: readonly SkillSource[];
}

export interface SourcedSkill {
  skill: Skill;
  source: SkillSource;
}

/**
 * The skills read from files, by file version, for this process: every step
 * of a run discovers its whole catalog, and an unchanged file is read and
 * parsed once. Bounded by the characters of instructions held; past the bound
 * the least recently used go.
 */
const ScannedSkills = Context.Reference('@texra-ai/worldline/ScannedSkills', {
  defaultValue: () =>
    new LRUCache<string, ScannedFile & { readonly found: DiscoveredSkill }>({
      maxSize: 16_000_000,
      sizeCalculation: ({ found }) => found.skill.body.length,
    }),
});

/**
 * What `scan` reads from the skill file `file`, or what it read when the file
 * was last as it is now. A file that made no skill is scanned again: what
 * kept it from one (a permission) can change without its version. `as` tells
 * apart the two ways one file is read.
 */
const scanOnce = Effect.fnUntraced(function* (
  as: 'package' | 'command',
  file: string,
  scan: Effect.Effect<ScannedFile, never, FileSystem.FileSystem>,
) {
  const fs = yield* FileSystem.FileSystem;
  const scanned = yield* ScannedSkills;
  const version = yield* fs.stat(file).pipe(
    Effect.flatMap((info) => fileVersion(file, info)),
    // `scan` reports what keeps the file from being read.
    Effect.orElseSucceed(() => undefined),
  );
  if (version === undefined) return yield* scan;
  const key = `${as}\0${version}`;
  const held = scanned.get(key);
  if (held !== undefined) return held;
  const { found, errors } = yield* scan;
  if (found !== undefined)
    scanned.set(key, {
      found: { ...found, skill: Object.freeze(found.skill) },
      errors,
    });
  return { found, errors };
});

/**
 * Discover one-level `SKILL.md` packages below `root`, in directory-name order.
 * A missing root is empty because user and project skill directories are
 * optional. Per-skill failures are reported and do not abort discovery. A
 * non-directory entry is not a skill package and is skipped silently.
 */
const scanSkillRoot = Effect.fn('skills.scanSkillRoot')(function* (
  root: string,
  required: boolean,
): Effect.fn.Return<SkillRootScan, never, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const skills: DiscoveredSkill[] = [];
  const errors: SkillLoadIssue[] = [];

  const names: string[] | undefined = yield* fs.readDirectory(root).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        if (!meansAbsent(error)) {
          errors.push(
            issue('error', error.message, {
              path: root,
              ...(required && { code: 'source_error' }),
            }),
          );
        }
        return undefined;
      }),
    ),
  );
  if (names === undefined) return { skills, errors };

  const entries = yield* Effect.forEach(
    names.toSorted(),
    (name) => {
      const skillDir = path.join(root, name);
      const skillPath = path.join(skillDir, SKILL_FILE_NAME);
      const scan = fs.realPath(skillPath).pipe(
        Effect.flatMap((realPath) =>
          Effect.map(loadSkillDirectory(skillDir), (loaded) => ({
            errors: loaded.errors,
            found: loaded.skill && {
              skill: loaded.skill,
              realPath,
              entryName: name,
            },
          })),
        ),
        Effect.catch((error) =>
          Effect.succeed({
            errors: meansAbsent(error)
              ? []
              : [issue('warning', error.message, { path: skillPath })],
            found: undefined,
          }),
        ),
      );
      return scanOnce('package', skillPath, scan);
    },
    { concurrency: 16 },
  );

  for (const entry of entries) {
    errors.push(...entry.errors);
    if (entry.found) skills.push(entry.found);
  }

  return { skills, errors };
});

/**
 * Why a `required` skill source is missing or not the file or directory it
 * should be, if so.
 */
function validateRequiredSource(
  source: SkillSource,
): Effect.Effect<SkillLoadIssue | undefined, never, FileSystem.FileSystem> {
  const expected = isCommandFile(source) ? 'File' : 'Directory';
  return FileSystem.FileSystem.use((fs) => fs.stat(source.path)).pipe(
    Effect.map((info) =>
      info.type === expected
        ? undefined
        : issue('error', `Skill source is not a ${expected.toLowerCase()}`, {
            path: source.path,
            code: 'source_error',
          }),
    ),
    Effect.catch((error) =>
      Effect.succeed(
        issue(
          'error',
          meansAbsent(error) ? 'Skill source does not exist' : error.message,
          { path: source.path, code: 'source_error' },
        ),
      ),
    ),
  );
}

/**
 * Discover skills from tiers of roots in precedence order. A skill name or
 * canonical `SKILL.md` file is accepted only from the first source that
 * provides it.
 */
export const discoverSkillSources = Effect.fn('skills.discoverSkillSources')(
  function* (
    tiers: readonly SkillSourceTier[],
  ): Effect.fn.Return<
    { skills: SourcedSkill[]; errors: SkillLoadIssue[] },
    never,
    FileSystem.FileSystem
  > {
    const skills: SourcedSkill[] = [];
    const errors: SkillLoadIssue[] = [];
    const seenNames = new Set<string>();
    const seenRealPaths = new Set<string>();

    const accept = (
      found: readonly (DiscoveredSkill & { source: SkillSource })[],
    ) => {
      for (const { skill, realPath, source } of found) {
        const duplicate = seenRealPaths.has(realPath)
          ? `path ${realPath}`
          : seenNames.has(skill.name)
            ? `name "${skill.name}"`
            : undefined;
        if (duplicate !== undefined) {
          errors.push(
            issue('warning', `Skipping duplicate skill ${duplicate}`, {
              path: skill.path,
            }),
          );
          continue;
        }
        seenRealPaths.add(realPath);
        seenNames.add(skill.name);
        skills.push({ skill, source });
      }
    };

    // Scan every source concurrently; accept results in precedence order.
    const scannedTiers = yield* Effect.forEach(
      tiers,
      (tier) =>
        Effect.forEach(
          tier.sources,
          Effect.fnUntraced(function* (source) {
            const required = source.required === true;
            const invalid = required
              ? yield* validateRequiredSource(source)
              : undefined;
            if (invalid) return { source, skills: [], errors: [invalid] };
            if (!isCommandFile(source))
              return {
                source,
                ...(yield* scanSkillRoot(source.path, required)),
              };
            // A root holding the one skill the command file is.
            const file = source.path;
            const { found, errors } = yield* scanOnce(
              'command',
              file,
              Effect.map(loadCommandFile(file, required), (loaded) => ({
                errors: loaded.errors,
                found: loaded.skill && {
                  skill: loaded.skill,
                  realPath: file,
                  entryName: path.basename(file),
                },
              })),
            );
            return { source, skills: found ? [found] : [], errors };
          }),
          { concurrency: 8 },
        ).pipe(Effect.map((sources) => ({ tier, sources }))),
      { concurrency: 'unbounded' },
    );

    for (const { tier, sources } of scannedTiers) {
      // A pooled tier accepts once, after every root is scanned.
      const pooled: (DiscoveredSkill & { source: SkillSource })[] = [];
      for (const { source, ...scanned } of sources) {
        errors.push(...scanned.errors);
        const { plugin } = source;
        const found = scanned.skills.map((entry) => ({
          ...entry,
          source,
          ...(plugin?.kind === 'installed' && {
            skill: {
              ...entry.skill,
              name: qualifiedName(plugin.name, entry.skill.name),
            },
          }),
        }));
        if (tier.pooled === true) pooled.push(...found);
        else accept(found);
      }
      accept(
        pooled.toSorted(
          Order.mapInput(Order.String, (skill) => skill.entryName),
        ),
      );
    }

    return { skills, errors };
  },
);
