import { Schema } from 'effect';

import { Sha256Schema } from './identifiers';
import { SkillNameSchema } from './skillName';

/**
 * The trust decision the user accepted for an installed plugin: the version
 * it was at and a digest of every file it ships and what its MCP servers run
 * or ask (their specs, a keyed digest of their env or header values, and the external
 * commands and files they name). The plugin loads only while its current
 * version and digest match, so another version, or any edit, asks again.
 */
const PluginTrustSchema = Schema.Struct({
  version: Schema.NullOr(Schema.String),
  digest: Sha256Schema,
});
export type PluginTrust = typeof PluginTrustSchema.Type;

/**
 * One installed plugin, persisted as a row of the `plugins.records`
 * state: the one install record every host reads and writes (a CLI's
 * plugin command, a settings page). The plugin keeps its own manifest
 * (`.claude-plugin/plugin.json` or `.codex-plugin/plugin.json`); this row is
 * where it lives, whether it is
 * enabled, the trust given to it, and what stands in for a manifest the
 * plugin does not have (the marketplace entry's skill paths, version and
 * description). What the plugin holds is read from its folder each time,
 * never stored here.
 *
 * `name` takes the skill-name grammar, which also makes it a safe single path
 * segment for the directory that holds the checkouts of a plugin fetched with
 * git, which the harness owns; a local plugin is referenced in place.
 */
export const InstalledPluginSchema = Schema.Struct({
  name: SkillNameSchema,
  origin: Schema.Union([
    /** A folder of the user's, at `path`. */
    Schema.Struct({ kind: Schema.Literal('local') }),
    Schema.Struct({
      kind: Schema.Literal('git'),
      url: Schema.NonEmptyString,
      /** The git ref asked for at install; absent means the remote's HEAD. */
      ref: Schema.optional(Schema.NonEmptyString),
      /** The commit the managed checkout is pinned to. */
      commit: Schema.String.check(Schema.isPattern(/^[0-9a-f]{40,64}$/)),
    }),
  ]),
  /** Absolute path of the plugin root, the directory holding its manifest. */
  path: Schema.NonEmptyString,
  /** The marketplace entry's version, description and skill roots
   *  (relative to `path`), for a plugin with no manifest of its own. */
  version: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  skills: Schema.optional(Schema.Array(Schema.String)),
  /**
   * Whether the plugin loads. An install records it disabled; enabling it
   * asks the user to trust it as it is (`trust`). A disabled plugin stays
   * installed, pinned and trusted, and contributes nothing.
   */
  enabled: Schema.Boolean,
  /** The last trust decision the user accepted; kept in the same row, so
   *  one write changes both, and removing the plugin removes its trust. */
  trust: Schema.optional(PluginTrustSchema),
});
/** One installed plugin's record: where it came from, whether it is
 *  enabled, and the trust a person last gave it. */
export type InstalledPlugin = typeof InstalledPluginSchema.Type;

/**
 * A plugin's content identity in the short form shown to people: its first
 * twelve characters, as git abbreviates a commit. The same length is used
 * for a managed plugin's git `commit` and a trust digest, so each reads the same width wherever it is displayed.
 */
export const shortPluginId = (id: string): string => id.slice(0, 12);

/** Where an installed plugin came from, as people read it: its git URL and
 *  the commit its checkout is pinned to, or `(local)` for a folder. */
export const pluginSourceText = ({
  origin,
  path,
}: Pick<InstalledPlugin, 'origin' | 'path'>): string =>
  origin.kind === 'git'
    ? `${origin.url} at ${shortPluginId(origin.commit)}`
    : `${path} (local)`;
