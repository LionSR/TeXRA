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
  | { readonly kind: 'git'; readonly url: string; readonly ref?: string };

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
  if (typeof source !== 'string' && source.source === 'github' && source.repo) {
    return {
      kind: 'git',
      url: githubCloneUrl(source.repo),
      ref: source.ref,
    } satisfies PluginCandidate;
  }
  if (typeof source !== 'string' && source.source === 'url' && source.url) {
    return {
      kind: 'git',
      url: source.url,
      ref: source.ref,
    } satisfies PluginCandidate;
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
