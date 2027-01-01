// The marketplace files that list plugins, in the formats other agents
// publish: Claude Code's `.claude-plugin/marketplace.json` and Codex's
// `.agents/plugins/marketplace.json`. A source directory is one plugin when
// it holds a plugin manifest (`./pluginManifest`), else the plugins its
// marketplace lists.

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Array as Arr, Effect, Option, Result, Schema } from 'effect';

// Local imports - this module's neighbours
import {
  ComponentPathsSchema,
  containedPath,
  failPlugin,
  PLUGIN_MANIFEST_FILES,
  PluginRequestError,
  readJsonFile,
  readPluginManifests,
} from './pluginManifest';

const MARKETPLACE_FILES = [
  path.join('.claude-plugin', 'marketplace.json'),
  path.join('.agents', 'plugins', 'marketplace.json'),
] as const;

/**
 * A marketplace entry's `source`: a path relative to the marketplace root, or
 * an object whose `source` names the kind. v1 installs `local`, `github` and
 * `url` kinds; any other kind is refused by name when it is selected.
 */
const MarketplaceSourceSchema = Schema.Union([
  Schema.String,
  Schema.Struct({
    source: Schema.String,
    path: Schema.optional(Schema.String),
    repo: Schema.optional(Schema.String),
    url: Schema.optional(Schema.String),
    ref: Schema.optional(Schema.String),
  }),
]);

/** The clone URL of a GitHub `<owner>/<repo>`, written with or without its
 *  `.git`. */
export const githubCloneUrl = (repo: string): string =>
  `https://github.com/${repo.replace(/\.git$/, '')}.git`;

// Remote transports only: a local repository is installed by its path, so a
// marketplace cannot name `file://` to copy another checkout on this machine.
const GIT_URL = /^(?:(?:https|ssh|git):\/\/|[\w.-]+@[\w.-]+:)/;
/** A ref git takes as a plain name: no leading dash, no option smuggling. */
const SAFE_REF = /^[\w][\w./-]*$/;

/** Whether `text` names a remote git repository (https, ssh or git). */
export const isRemoteGitUrl = (text: string): boolean => GIT_URL.test(text);

/** A repository git may fetch a plugin from: a remote URL and, when one is
 *  asked for, a plain ref (absent: the remote's HEAD). */
export interface GitSource {
  readonly kind: 'git';
  readonly url: string;
  readonly ref?: string;
}

/** The git source `url` at `ref`, or why git may not be handed it: the one
 *  check every source passes, typed or listed by a marketplace, before git
 *  sees it. */
export const gitSource = (
  url: string,
  ref: string | undefined,
): Result.Result<GitSource, string> => {
  if (!isRemoteGitUrl(url))
    return Result.fail(`${url} is not a remote git URL (https, ssh or git).`);
  if (ref !== undefined && !SAFE_REF.test(ref))
    return Result.fail(`"${ref}" is not a git branch, tag or commit.`);
  // The store refuses a present `undefined`, which is not JSON.
  return Result.succeed({
    kind: 'git',
    url,
    ...(ref !== undefined && { ref }),
  });
};

const MarketplaceEntrySchema = Schema.Struct({
  name: Schema.String,
  source: MarketplaceSourceSchema,
  description: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  skills: Schema.optional(ComponentPathsSchema),
});
type MarketplaceEntry = typeof MarketplaceEntrySchema.Type;

const MarketplaceSchema = Schema.Struct({
  name: Schema.String,
  metadata: Schema.optional(
    Schema.Struct({ pluginRoot: Schema.optional(Schema.String) }),
  ),
  plugins: Schema.Array(MarketplaceEntrySchema),
});

/** A plugin a source directory offers: in the directory, or fetched by git. */
export type PluginCandidate =
  | {
      readonly kind: 'dir';
      readonly dir: string;
      readonly entry?: MarketplaceEntry;
    }
  | GitSource;

const localSourcePath = (source: { source: string; path?: string }) =>
  source.source === 'local' ? source.path : undefined;

const marketplaceCandidate = Effect.fn('marketplaceCandidate')(function* (
  root: string,
  pluginRoot: string,
  entry: MarketplaceEntry,
) {
  const { source } = entry;
  const localPath =
    typeof source === 'string' ? source : localSourcePath(source);
  if (localPath !== undefined) {
    const dir = yield* containedPath(root, path.join(pluginRoot, localPath));
    if (dir === undefined) {
      return yield* failPlugin(
        `Marketplace plugin ${entry.name} points at "${localPath}", which does not exist.`,
      );
    }
    return { kind: 'dir', dir, entry } satisfies PluginCandidate;
  }
  const listed = typeof source === 'string' ? undefined : source;
  const url =
    listed?.source === 'github' && listed.repo
      ? githubCloneUrl(listed.repo)
      : listed?.source === 'url'
        ? listed.url
        : undefined;
  if (url) {
    const git = gitSource(url, listed?.ref);
    if (Result.isFailure(git))
      return yield* failPlugin(
        `Marketplace plugin ${entry.name} lists a git source that cannot be fetched: ${git.failure}`,
      );
    return git.success;
  }
  return yield* failPlugin(
    `Marketplace plugin ${entry.name} uses a "${typeof source === 'string' ? source : source.source}" source, which cannot be installed yet. Supported: a relative path, "local", "github" and "url".`,
  );
});

/**
 * The plugins a source directory offers. A plugin manifest makes the
 * directory one plugin; otherwise a marketplace lists them, narrowed to
 * `only` when names are given. A marketplace listing several plugins needs
 * that narrowing, so an install never pulls in more than the user named.
 */
export const readPluginCandidates = Effect.fn('readPluginCandidates')(
  function* (root: string, only: readonly string[]) {
    if ((yield* readPluginManifests(root)).length > 0) {
      if (only.length > 0) {
        return yield* new PluginRequestError({
          message: `${root} is a single plugin, not a marketplace; drop --plugin.`,
        });
      }
      return [{ kind: 'dir', dir: root }] satisfies PluginCandidate[];
    }
    const found = yield* Effect.findFirstFilter(MARKETPLACE_FILES, (file) =>
      readJsonFile(path.join(root, file), MarketplaceSchema).pipe(
        Effect.map(Result.fromNullishOr(() => undefined)),
      ),
    );
    if (Option.isNone(found)) {
      return yield* failPlugin(
        `No plugin found in ${root}: expected ${[...PLUGIN_MANIFEST_FILES, ...MARKETPLACE_FILES].join(', ')}.`,
      );
    }
    const marketplace = found.value;
    const names = marketplace.plugins.map((entry) => entry.name);
    const unknown = Arr.difference(only, names);
    if (unknown.length > 0) {
      return yield* new PluginRequestError({
        message: `Marketplace ${marketplace.name} has no plugin named ${unknown.join(', ')}. It lists: ${names.join(', ')}.`,
      });
    }
    if (only.length === 0 && names.length > 1) {
      return yield* new PluginRequestError({
        message: `Marketplace ${marketplace.name} lists ${names.length} plugins (${names.join(', ')}). Choose with --plugin <name>.`,
      });
    }
    const selected = marketplace.plugins.filter(
      (entry) => only.length === 0 || only.includes(entry.name),
    );
    return yield* Effect.forEach(selected, (entry) =>
      marketplaceCandidate(
        root,
        marketplace.metadata?.pluginRoot ?? '.',
        entry,
      ),
    );
  },
);
