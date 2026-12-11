/**
 * The `mcpServers` map of Claude's `.mcp.json` shape
 * (`{ "<name>": { "command", "args"?, "env"? } }`), stdio servers only: the
 * one reader of the storage root's `mcp.json` (`@tools/mcp/mcpConfig`) and
 * of the servers an installed plugin declares (`./pluginManifest`). An entry
 * that does not validate is skipped with a warning its reader reports. It
 * also names that file's path and a configured server's plugin id.
 */
// Node imports
import { createHmac, randomBytes } from 'node:crypto';
import * as path from 'node:path';

// Third-party imports
import { Array as Arr, Effect, Result, Schema } from 'effect';
import stableStringify from 'safe-stable-stringify';

// Local imports - shared contracts
import { Settings, type SettingsStores } from '@shared/config/settings';
import type { StateKey } from '@shared/state/stateSettings';
import { MCP_NAME_SEPARATOR } from '@shared/tools/toolDisplayName';

// Local imports - utilities
import { isPathName } from '@utils/system/platformPaths';

/** One configured stdio server, as the MCP plugin spawns it. */
export interface McpServerConfig {
  /** The `<server>` in its tools' `mcp__<server>__<tool>` names. */
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** The directory it runs in: an installed plugin's root. */
  readonly cwd?: string;
}

/** The user's MCP config file: `mcp.json` at a storage root. */
export function mcpConfigPathOf(storageRoot: string): string {
  return path.join(storageRoot, 'mcp.json');
}

/** The plugin id of the configured server named `server`. */
export const mcpPluginId = (server: string): string => `mcp:${server}`;

/** The per-install key MCP env values are digested under, as app state
 *  stores it: 32 random bytes, hex. */
const MCP_REVISION_KEY = {
  key: 'mcp.revisionKey',
  schema: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
} as const satisfies StateKey<string>;

/**
 * The key a server's env values are digested under: random per install,
 * created once in app state, never written to history. The same env values
 * digest the same across restarts, and a recorded digest cannot be checked
 * against a guessed value. A stored key is only read; an absent one is
 * created once (`Settings.stateOrCreate`, so a concurrent creator's key
 * wins). A stored value that is not a key is replaced, loudly: every server
 * then records a new revision once, and every plugin with a server asks for
 * trust again.
 */
export const revisionKey = Effect.fn('mcpServers.revisionKey')(function* (
  globalState: SettingsStores['globalState'],
) {
  return yield* Settings.stateOrCreate(globalState, MCP_REVISION_KEY, () =>
    randomBytes(32).toString('hex'),
  );
});

/** A keyed digest of a server's env values, unreadable back to a value. */
export const envDigest = (key: string, env: Readonly<Record<string, string>>) =>
  createHmac('sha256', Buffer.from(key, 'hex'))
    .update(stableStringify(env))
    .digest('hex');

/**
 * The PATH a server's entry names for itself, in any casing (the last one
 * when it names several), or `undefined` when it names none and runs on the
 * process's. The one reading for the spawn, which runs the command on it,
 * and for a plugin's trust digest, which pins the binary found on it.
 */
export const serverOwnPath = (
  server: Pick<McpServerConfig, 'env'>,
): string | undefined =>
  Object.entries(server.env).findLast(([name]) => isPathName(name))?.[1];

/**
 * A server name: the `<server>` in its tools' `mcp__<server>__<tool>` names,
 * so it takes their characters, stays short enough to leave room for a tool
 * name, and never contains the `__` separator. A tool name is split at its
 * first `__`, so a name ending in `_` would be read one character short
 * (`mcp__foo___tool` as server `foo`); such a name is refused.
 */
export const ServerNameSchema = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9_-]{1,32}$/),
)
  .check(
    Schema.makeFilter((name) => !name.includes(MCP_NAME_SEPARATOR), {
      message: `must not contain "${MCP_NAME_SEPARATOR}"`,
    }),
  )
  .check(
    Schema.makeFilter((name) => !name.endsWith('_'), {
      message:
        'must not end in "_": its tool names would split at the wrong "__"',
    }),
  );

const McpServerEntrySchema = Schema.Struct({
  type: Schema.optional(Schema.Literal('stdio')),
  command: Schema.NonEmptyString,
  args: Schema.optional(Schema.Array(Schema.String)),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

/**
 * The servers of one `mcpServers` map read from `where`, and a warning for
 * each entry skipped: an invalid name, or anything but a stdio server with a
 * command.
 */
export function parseMcpServers(
  where: string,
  servers: Readonly<Record<string, unknown>>,
): { servers: McpServerConfig[]; warnings: string[] } {
  const [parsed, warnings] = Arr.partition(
    Object.entries(servers),
    ([name, raw]) =>
      Result.all([
        Schema.decodeUnknownResult(ServerNameSchema)(name),
        Schema.decodeUnknownResult(McpServerEntrySchema)(raw),
      ]).pipe(
        Result.mapBoth({
          onSuccess: ([, entry]) => ({
            name,
            command: entry.command,
            args: entry.args ?? [],
            env: entry.env ?? {},
          }),
          onFailure: (error) =>
            `MCP server "${name}" in ${where} is skipped (only stdio servers with a command are supported): ${error.message}`,
        }),
      ),
  );
  return { servers: parsed, warnings };
}
