/**
 * One MCP server, connected in a scope through effect/ai's `McpClient`, its
 * tools listed. A stdio one is spawned with a scrubbed environment and
 * stopped (stdin closed, then SIGTERM, then SIGKILL) when the scope closes;
 * an HTTP one holds nothing open between requests. The scope is its project's catalog entry for its spec and
 * revision (`ToolCatalog`), so the process lives while some open run or step
 * of that project holds it and for the catalog's idle time after the last
 * one lets go (`projectServers`, `./mcpConfig`).
 *
 * The client speaks MCP 2026-07-28 and nothing older: a server that rejects
 * that revision does not start, and its failure says to update it. Each
 * listed tool becomes a runtime tool named `mcp__<server>__<tool>` whose
 * JSON Schema passes through as its parameters. Every call is never
 * parallel-safe, finishes as outcome unknown when a resume finds it
 * interrupted (the model decides), and is bounded by the third-party deadline
 * (`@tools/thirdPartyTool`) and an output cap. An interrupted call tells the
 * server it is cancelled.
 *
 * A server that fails to spawn, initialize or list answers its failure and
 * no tools, with a warning in the process log; the run that names it shows
 * the failure in its transcript.
 */
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Schema,
  Scope,
  Stream,
} from 'effect';
import {
  McpClient,
  type McpClientError,
  McpProtocol,
  type McpSchema,
} from 'effect/ai';
import { FetchHttpClient, HttpClient } from 'effect/http';
import { ChildProcessSpawner } from 'effect/process';
import { SubscriptionAccounts } from '@texra-ai/llm/node';

import type { ITool } from '@tools/core/ToolTypes';
import type { PluginToolServices } from '@tools/toolServices';
import {
  type McpHttpServer,
  type McpServerConfig,
  type McpStdioServer,
  shownServerUrl,
} from '@common/plugins/mcpServers';
import { withLogChannel } from '@logger/effectLog';
import type { ToolResult } from '@shared/schemas';
import {
  MAX_TOOL_NAME_LENGTH,
  MCP_NAME_SEPARATOR,
  MCP_TOOL_PREFIX,
  TOOL_NAME_HASH_LENGTH,
} from '@shared/tools/toolDisplayName';
import { errorResult, executed } from '@tools/core/result';
import { thirdPartyTool } from '@tools/thirdPartyTool';
import { serviceClient } from '@tools/timeouts';
import { inheritedEnv } from '@utils/system/envFlags';
import {
  isPathName,
  pathValue,
  withCommandDirs,
} from '@utils/system/platformPaths';
import { argvCommand } from '@utils/system/windowsCommandLine';
import { keepStderrTail } from '@utils/system/execUtils';
import { truncatedHexId } from '@utils/core/idHash';
import { toErrorMessage } from '@utils/errors/errorMessage';

const CHANNEL = 'mcp';

/** What a server answers once up: its tools, or why none. */
export interface LoadedPluginTools {
  readonly tools: ReadonlyMap<string, ITool<Error, PluginToolServices>>;
  /** Why the server offers no tools (it failed to start). */
  readonly failure?: string;
  /** Completes once the process of a server that came up has exited: its
   *  tools can only fail from then on. */
  readonly exited?: Effect.Effect<void>;
}

/** The revision the client speaks. A server that does not accept it fails
 *  the start: one written on the official TypeScript SDK needs its 2.0 and
 *  the `serveStdio` or `createMcpHandler` entry. */
const PROTOCOL = McpProtocol.v2026_07_28;
const START_TIMEOUT = Duration.seconds(30);
/** How long the process group has after SIGTERM before SIGKILL, and how
 *  long an exited server's stderr may take to finish draining. */
const STOP_TIMEOUT = Duration.seconds(2);
const STDERR_TAIL_LIMIT = 2048;
const INVALID_NAME_CHARS = /[^A-Za-z0-9_-]/g;

/** Credential-shaped variables stay out of a server's environment unless its
 *  config entry names them in `env`: the host app's provider keys must never
 *  reach a third-party process implicitly. */
const SENSITIVE_ENV_NAME = /KEY|PASSWORD|SECRET|TOKEN|CREDENTIAL/i;

/** The server could not be reached, connected or listed. */
class McpStartError extends Schema.TaggedError<McpStartError>()(
  'McpStartError',
  { message: Schema.String },
) {}

/**
 * The model-facing name of one server tool: `mcp__<server>__<tool>` when
 * that is already a valid function name, else the name with invalid
 * characters replaced and cut to fit, plus a hash of the identity so two
 * tools never collapse into one name.
 */
function mcpToolName(server: string, tool: string): string {
  const joined = `${MCP_TOOL_PREFIX}${server}${MCP_NAME_SEPARATOR}${tool}`;
  const normalized = joined.replaceAll(INVALID_NAME_CHARS, '_');
  if (normalized === joined && normalized.length <= MAX_TOOL_NAME_LENGTH)
    return normalized;
  const suffix = truncatedHexId(`${server}\0${tool}`, TOOL_NAME_HASH_LENGTH);
  return `${normalized.slice(0, MAX_TOOL_NAME_LENGTH - TOOL_NAME_HASH_LENGTH - 1)}_${suffix}`;
}

/** This machine's environment, minus credential-shaped names, plus the
 *  entry's, on the PATH its command is pinned on (`externalFiles`), so the
 *  pinned binary runs: the entry's own (`pathValue`), else the process's,
 *  extended either way. */
const serverEnv = Effect.fn('serverEnv')(function* (config: McpStdioServer) {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '' };
  for (const [name, value] of Object.entries(yield* inheritedEnv))
    if (!SENSITIVE_ENV_NAME.test(name) && !isPathName(name)) env[name] = value;
  for (const [name, value] of Object.entries(config.env))
    if (!isPathName(name)) env[name] = value;
  return yield* withCommandDirs({
    ...env,
    PATH: pathValue(config.env) ?? env.PATH,
  });
});

/** A client failure as one line: the client's own wording, then its cause
 *  (the spawn error, the field a listing failed to decode), with an HTTP
 *  server's address as it may be shown. */
function clientMessage(
  config: McpServerConfig,
  error: McpClientError.McpClientError,
): string {
  const { reason } = error;
  if (reason._tag === 'HttpError' && [401, 403].includes(reason.status))
    return `it refused the connection (HTTP ${reason.status}): it needs a credential, or another one, in its "headers"; signing in to a server is not supported yet`;
  if (
    reason._tag === 'HttpError' &&
    reason.status >= 300 &&
    reason.status < 400
  )
    return `it answered with a redirect (HTTP ${reason.status}), which is not followed: use the address it leads to as its "url"`;
  const cause = 'cause' in reason ? reason.cause : undefined;
  const text =
    cause === undefined
      ? reason.message
      : `${reason.message}: ${toErrorMessage(cause)}`;
  return config.type === 'http'
    ? text.replaceAll(config.url, shownServerUrl(config.url))
    : text;
}

/** Why a server did not accept the connection. The first request
 *  (`server/discover`) exists from the client's revision on, so a server that
 *  answers it with an error is taken for an older one, whatever the code: the
 *  Python SDK's 1.x answers an unknown method as invalid parameters. */
function startMessage(
  config: McpServerConfig,
  error: McpClientError.McpClientError,
): string {
  const { reason } = error;
  const message = clientMessage(config, error);
  return reason._tag === 'UnsupportedError' ||
    ('code' in reason && reason.code !== undefined)
    ? `it does not accept MCP ${PROTOCOL.protocolVersion}, which is required (${message}); update the server`
    : message;
}

/** The text a call result carries. */
function resultText(result: McpSchema.CallToolResult): string {
  const parts = result.content.map((item) =>
    item.type === 'text' ? item.text : `[${item.type} content omitted]`,
  );
  if (parts.length === 0 && result.structuredContent !== undefined)
    parts.push(JSON.stringify(result.structuredContent));
  return parts.join('\n');
}

/** One listed tool as a runtime tool over the server's connection. */
function mcpTool(
  config: McpServerConfig,
  client: McpClient.McpClient,
  listed: McpSchema.Tool,
): ITool<Error, PluginToolServices> {
  const server = config.name;
  return thirdPartyTool(`MCP tool ${listed.name}`, {
    definition: {
      name: mcpToolName(server, listed.name),
      description:
        listed.description ??
        `The "${listed.name}" tool of the MCP server "${server}".`,
      parameters: listed.inputSchema,
    },
    // The dispatch hands a JSON object: the parameters are a JSON Schema.
    call: (input) =>
      client
        // cast: the input as the dispatch decoded it, per the note above.
        .callTool({ tool: listed, arguments: input as Schema.JsonObject })
        .pipe(
          Effect.map((result): ToolResult => {
            const text = resultText(result);
            return result.isError === true
              ? errorResult(text || `${listed.name} failed.`)
              : executed(text, `${server}: ${listed.name}`);
          }),
          Effect.catch((error) =>
            Effect.succeed(
              errorResult(
                `MCP server "${server}" failed ${listed.name}: ${clientMessage(config, error)}`,
              ),
            ),
          ),
        ),
  });
}

/**
 * The spawner the client starts `server` with. The client drains a server's
 * stderr and drops it; this one keeps its tail and logs it once the process
 * exits, to the process log only, never into tool results, since it may hold
 * credentials. `stopping` marks a stop the scope makes, which logs nothing:
 * the client's own close (stdin, then signals) is the exit there. `exited`
 * completes once the process has exited and that is logged: its reader closes
 * the scope the log is written in.
 */
const stderrLogging = Effect.fn('stderrLogging')(function* (server: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const exited = yield* Deferred.make<void>();
  let stopped = false;
  const stopping = Effect.sync(() => {
    stopped = true;
  });
  const logging = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      const handle = yield* spawner.spawn(command);
      const stderr = yield* keepStderrTail(handle.stderr, STDERR_TAIL_LIMIT);
      yield* Effect.forkScoped(
        Effect.gen(function* () {
          const code = yield* Effect.orElseSucceed(
            handle.exitCode,
            () => 'unknown' as const,
          );
          yield* stderr.ended.pipe(Effect.timeoutOption(STOP_TIMEOUT));
          const tail = (yield* stderr.tail).trim();
          if (!stopped && tail)
            yield* Effect.logWarning(
              `MCP server "${server}" exited (code ${code}); its stderr:\n${tail}`,
            ).pipe(withLogChannel(CHANNEL));
          yield* Deferred.succeed(exited, undefined);
        }),
      );
      return ChildProcessSpawner.makeHandle({
        ...handle,
        stderr: stderr.stream.pipe(Stream.encodeText),
      });
    }),
  );
  return { spawner: logging, stopping, exited: Deferred.await(exited) };
});

/** Spawn a stdio server in the caller's scope. */
const stdioTransport = Effect.fn('stdioTransport')(function* (
  config: McpStdioServer,
) {
  const stderr = yield* stderrLogging(config.name);
  const transport = yield* McpClient.stdio({
    command: argvCommand(config.command, config.args, {
      env: yield* serverEnv(config),
      extendEnv: false,
      // After the client's own close: SIGTERM to the process group, then
      // SIGKILL once this has passed.
      forceKillAfter: STOP_TIMEOUT,
      ...(config.cwd === undefined ? {} : { cwd: config.cwd }),
    }),
    protocol: PROTOCOL,
  }).pipe(
    Effect.provideService(
      ChildProcessSpawner.ChildProcessSpawner,
      stderr.spawner,
    ),
  );
  // Runs before the transport's close, which ends the process.
  yield* Effect.addFinalizer(() => stderr.stopping);
  return { transport, exited: stderr.exited };
});

/** Ask an HTTP server through the work's proxy policy. A redirect is not
 *  followed: it would carry the entry's headers to an address nobody named. */
const httpTransport = Effect.fn('httpTransport')(function* ({
  url,
  headers,
}: McpHttpServer) {
  const client = HttpClient.transform(yield* serviceClient, (response) =>
    Effect.provideService(response, FetchHttpClient.RequestInit, {
      redirect: 'manual',
    }),
  );
  const transport = yield* McpClient.http({
    url,
    headers,
    protocol: PROTOCOL,
  }).pipe(Effect.provideService(HttpClient.HttpClient, client));
  return { transport, exited: undefined };
});

/** Connect and list, in the caller's scope. */
const connect = Effect.fn('connect')(function* (config: McpServerConfig) {
  const { transport, exited } = yield* config.type === 'http'
    ? httpTransport(config)
    : stdioTransport(config);
  const client = yield* McpClient.make({
    // The app the process runs, as it names itself to model providers.
    name: (yield* SubscriptionAccounts).client.id,
    version: '1',
  }).pipe(
    Effect.provideService(McpClient.Transport, transport),
    Effect.mapError(
      (error) => new McpStartError({ message: startMessage(config, error) }),
    ),
  );
  const tools = new Map<string, ITool<Error, PluginToolServices>>();
  // A server that declares no tools capability lists none.
  for (const listed of yield* client.listTools()) {
    const tool = mcpTool(config, client, listed);
    tools.set(tool.definition.name, tool);
  }
  return { tools, exited };
});

/**
 * Bring `config`'s server up in the caller's scope, answering its tools, or
 * its failure (with the process already stopped) and none.
 */
export const acquireMcpServer = Effect.fn('acquireMcpServer')(function* (
  config: McpServerConfig,
): Effect.fn.Return<
  LoadedPluginTools,
  never,
  | Scope.Scope
  | ChildProcessSpawner.ChildProcessSpawner
  | HttpClient.HttpClient
  | SubscriptionAccounts
> {
  const scope = yield* Scope.fork(yield* Effect.scope, 'sequential');
  const result = yield* connect(config).pipe(
    Effect.mapError((error) =>
      error._tag === 'McpStartError'
        ? error
        : new McpStartError({ message: clientMessage(config, error) }),
    ),
    Effect.timeoutOrElse({
      duration: START_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new McpStartError({
            message: `No answer within ${Duration.format(START_TIMEOUT)}`,
          }),
        ),
    }),
    Scope.provide(scope),
    Effect.result,
  );
  if (result._tag === 'Success') return result.success;
  yield* Scope.close(scope, Exit.void);
  const failure = `MCP server "${config.name}" did not start: ${result.failure.message}`;
  yield* Effect.logWarning(failure).pipe(withLogChannel(CHANNEL));
  return { tools: new Map(), failure };
});
