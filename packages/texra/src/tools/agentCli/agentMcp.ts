/**
 * One Streamable HTTP server per external turn, visible only to the CLI
 * launched for that turn. A resumed conversation gets a new listener and
 * credential. Nothing is installed in the user's MCP configuration.
 */

// Node imports
import { createServer } from 'node:http';

// Third-party imports
import * as NodeHttpServer from '@effect/platform-node/NodeHttpServer';
import { ByteSize, Context, Effect, Layer, Schema } from 'effect';
import { McpProtocol, McpSchema, McpServer } from 'effect/ai';
import {
  HttpIncomingMessage,
  HttpRouter,
  HttpServer,
  HttpServerRequest,
  HttpServerResponse,
} from 'effect/http';

// Local imports
import {
  asToolError,
  type ExternalTurn,
  ToolError,
} from '@texra-ai/worldline/plugins';

/** The connection carried to the client by its own configuration channel. */
export interface AgentMcp {
  readonly name: string;
  readonly url: string;
  readonly token: string;
  readonly tools: readonly string[];
}

const answer = (text: string, isError = false) =>
  new McpSchema.CallToolResult({
    content: [McpSchema.TextContent.make({ text })],
    isError,
  });

/** Pin the maximum set at launch. A disabled plugin or detached window
 * loses access even if a client has cached an earlier tools/list. */
export const openAgentMcp = Effect.fn('openAgentMcp')(function* (
  tools: ExternalTurn['tools'],
) {
  const { definitions, instructions } = yield* tools;
  if (!definitions.length) return undefined;
  // A client may load a tool's description only once it looks for the tool,
  // so tools that no plugin introduces are introduced by how theirs opens.
  // Codex shows about the first 250 characters of this.
  const introductions = definitions.map(
    ({ name, description = '' }) => `${name}: ${description.split('\n', 1)[0]}`,
  );
  const names = new Set(definitions.map(({ name }) => name));
  const token = crypto.randomUUID();
  const name = 'texra';
  const registrations = McpServer.toolSource({
    list: tools.pipe(
      Effect.map(({ definitions }) =>
        definitions.flatMap((tool) =>
          names.has(tool.name)
            ? [
                new McpSchema.Tool({
                  name: tool.name,
                  description: tool.description,
                  inputSchema: Schema.decodeUnknownSync(McpSchema.ToolJson)(
                    tool.inputSchema,
                  ),
                }),
              ]
            : [],
        ),
      ),
      Effect.mapError(
        ({ message }) => new McpSchema.InternalError({ message }),
      ),
    ),
    owns: (tool) => names.has(tool),
    call: (name, args) =>
      Effect.gen(function* () {
        const tool = (yield* tools).definitions.find(
          (candidate) => candidate.name === name,
        );
        if (!tool || !names.has(name))
          return answer('This tool is no longer available.', true);
        return answer(yield* tool.call(args));
      }).pipe(
        Effect.catch((error) => Effect.succeed(answer(error.message, true))),
      ),
  });
  const app = McpServer.layerHttp({
    name,
    version: '1',
    instructions: instructions || introductions.join('\n'),
    path: '/mcp',
    protocols: [
      McpProtocol.v2025_11_25,
      McpProtocol.v2025_06_18,
      McpProtocol.v2025_03_26,
      McpProtocol.v2026_07_28,
    ],
    allowedOrigins: [],
    registrations,
  });
  const server = HttpRouter.serve(app, {
    disableLogger: true,
    disableListenLog: true,
    middleware: (next) =>
      Effect.gen(function* () {
        const { headers } = yield* HttpServerRequest.HttpServerRequest;
        if (headers.authorization !== `Bearer ${token}`)
          return HttpServerResponse.empty({ status: 401 });
        return yield* next.pipe(
          Effect.provideService(
            HttpIncomingMessage.MaxBodySize,
            ByteSize.mebibytes(1),
          ),
        );
      }),
  }).pipe(
    Layer.provideMerge(
      NodeHttpServer.layer(() => createServer(), {
        host: '127.0.0.1',
        port: 0,
        disablePreemptiveShutdown: true,
      }),
    ),
  );
  const { address } = Context.get(
    yield* Layer.build(server),
    HttpServer.HttpServer,
  );
  if (address._tag !== 'InetAddressV4')
    return yield* new ToolError('TeXRA MCP did not get a local TCP address.');
  return {
    name,
    url: `http://127.0.0.1:${address.port}/mcp`,
    token,
    tools: [...names],
  } satisfies AgentMcp;
}, Effect.mapError(asToolError));
