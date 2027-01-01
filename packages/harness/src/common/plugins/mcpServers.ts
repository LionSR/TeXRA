/**
 * The `mcpServers` map of Claude's `.mcp.json` shape, whose entry is a
 * program to run over stdio (`{ "command", "args"?, "env"? }`) or an address
 * to ask over Streamable HTTP (`{ "type": "http", "url", "headers"? }`): the
 * one reader of the storage root's `mcp.json` (`@tools/mcp/mcpConfig`) and
 * of the servers an installed plugin declares (`./pluginManifest`). An entry
 * that does not validate is skipped with a warning its reader reports. It
 * also names that file's path and a configured server's plugin id.
 */
// Node imports
import { createHmac, randomBytes } from 'node:crypto';
import * as path from 'node:path';

// Third-party imports
import { Array as Arr, Effect, Predicate, Result, Schema } from 'effect';
import stableStringify from 'safe-stable-stringify';

// Local imports - shared contracts
import { AppState, Settings } from '@shared/config/settings';
import type { StateKey } from '@shared/state/stateSettings';
import { MCP_NAME_SEPARATOR } from '@shared/tools/toolDisplayName';

/** A server the MCP plugin spawns and speaks to over stdio. */
export interface McpStdioServer {
  readonly type: 'stdio';
  /** The `<server>` in its tools' `mcp__<server>__<tool>` names. */
  readonly name: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  /** The directory it runs in: an installed plugin's root. */
  readonly cwd?: string;
}

/** A server the MCP plugin asks over Streamable HTTP. */
export interface McpHttpServer {
  readonly type: 'http';
  /** As a stdio server's. */
  readonly name: string;
  readonly url: string;
  /** Sent with every request. They hold its credential, if it takes one. */
  readonly headers: Readonly<Record<string, string>>;
}

/** One configured server. */
export type McpServerConfig = McpStdioServer | McpHttpServer;

/** A server's address as a listing and an error show it: a query may hold a
 *  credential, so it is left out. */
export const shownServerUrl = (url: string): string => {
  const { origin, pathname, search } = new URL(url);
  return `${origin}${pathname}${search && '?…'}`;
};

/** The user's MCP config file: `mcp.json` at a storage root. */
export function mcpConfigPathOf(storageRoot: string): string {
  return path.join(storageRoot, 'mcp.json');
}

/** The plugin id of the configured server named `server`. */
export const mcpPluginId = (server: string): string => `mcp:${server}`;

/** The per-install key MCP env and header values are digested under, as app state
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
 * then records a new revision once.
 */
export const revisionKey = Effect.flatMap(AppState, (state) =>
  Settings.stateOrCreate(state, MCP_REVISION_KEY, () =>
    randomBytes(32).toString('hex'),
  ),
);

/** A keyed digest of a server's env or header values, unreadable back to a
 *  value. */
export const envDigest = (key: string, env: Readonly<Record<string, string>>) =>
  createHmac('sha256', Buffer.from(key, 'hex'))
    .update(stableStringify(env))
    .digest('hex');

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

const StdioEntrySchema = Schema.Struct({
  type: Schema.optional(Schema.Literal('stdio')),
  command: Schema.NonEmptyString,
  args: Schema.optional(Schema.Array(Schema.String)),
  env: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

/** Why `entry` names no server this client can ask, without quoting it: its
 *  address and headers may hold credentials. */
const httpEntryProblem = ({
  url,
  headers = {},
}: typeof HttpEntrySchema.Type): string | undefined => {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== 'https:' && parsed?.protocol !== 'http:')
    return 'its url is not an http or https address';
  if (parsed.username || parsed.password)
    return 'its url holds a user name or password, which belongs in headers';
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol === 'http:' && !local && Object.keys(headers).length > 0)
    return 'its headers would cross the network unencrypted: use an https address';
  if ([url, ...Object.values(headers)].some((text) => text.includes('${')))
    return 'its url or headers name a ${variable}, which is not filled in here';
  const invalid = Object.entries(headers).find((header) =>
    Result.isFailure(Result.try(() => new Headers([header]))),
  );
  return invalid && `its header ${JSON.stringify(invalid[0])} is not valid`;
};

const HttpEntrySchema = Schema.Struct({
  type: Schema.Literal('http'),
  url: Schema.NonEmptyString,
  headers: Schema.optional(Schema.Record(Schema.String, Schema.String)),
});

/** One entry as the server it names, or why it is skipped. */
const readEntry = (
  name: string,
  raw: unknown,
): Result.Result<McpServerConfig, string> =>
  Predicate.hasProperty(raw, 'type') && raw.type !== 'stdio'
    ? Schema.decodeUnknownResult(HttpEntrySchema)(raw).pipe(
        Result.mapError(({ message }) => message),
        Result.flatMap((entry) => {
          const problem = httpEntryProblem(entry);
          return problem === undefined
            ? Result.succeed({ ...entry, name, headers: entry.headers ?? {} })
            : Result.fail(problem);
        }),
      )
    : Schema.decodeUnknownResult(StdioEntrySchema)(raw).pipe(
        Result.mapBoth({
          onSuccess: ({ command, args = [], env = {} }) =>
            ({ type: 'stdio', name, command, args, env }) as const,
          onFailure: ({ message }) => message,
        }),
      );

/**
 * The servers of one `mcpServers` map read from `where`, and a warning for
 * each entry skipped: an invalid name, or neither a program to run nor an
 * address to ask.
 */
export function parseMcpServers(
  where: string,
  servers: Readonly<Record<string, unknown>>,
): { servers: McpServerConfig[]; warnings: string[] } {
  const [parsed, warnings] = Arr.partition(
    Object.entries(servers),
    ([name, raw]) =>
      Schema.decodeUnknownResult(ServerNameSchema)(name).pipe(
        Result.mapError(({ message }) => message),
        Result.flatMap(() => readEntry(name, raw)),
        Result.mapError(
          (problem) =>
            `MCP server "${name}" in ${where} is skipped (it needs a command to run, or "type": "http" and a url): ${problem}`,
        ),
      ),
  );
  return { servers: parsed, warnings };
}
