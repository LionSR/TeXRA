/**
 * One call of a tool of Delphi.science's MCP server. Each call connects by
 * itself: on MCP 2026-07-28 a server keeps no session, so there is nothing
 * to hold between calls, and nothing is sent before the assistant asks.
 */
import { Duration, Effect, type Schema } from 'effect';
import { McpClient, McpProtocol, McpSchema } from 'effect/ai';
import { HttpClient } from 'effect/http';

import {
  randomizedExponentialBackoff,
  serviceClient,
  ToolError,
} from '@texra-ai/worldline/plugins';
import { TEXRA_CLIENT } from '@texra/shared/constants/texraClient';

const DELPHI_MCP_URL = 'https://delphi.science/mcp';
const DELPHI_TIMEOUT = Duration.seconds(30);

/** Call the server's tool `name`. The server writes what a caller can act on
 *  (a query it cannot read, a path that is not there) as an error result. */
export const callDelphi = Effect.fn('callDelphi')(
  function* (name: string, input: Schema.JsonObject) {
    // Every tool called here only reads, so a request can be sent again.
    const http = HttpClient.retryTransient(yield* serviceClient, {
      schedule: randomizedExponentialBackoff('1 second'),
      times: 2,
    });
    const transport = yield* McpClient.http({
      url: DELPHI_MCP_URL,
      protocol: McpProtocol.v2026_07_28,
      headers: { 'User-Agent': TEXRA_CLIENT.name },
    }).pipe(Effect.provideService(HttpClient.HttpClient, http));
    const client = yield* McpClient.make({
      name: TEXRA_CLIENT.id,
      version: '1',
    }).pipe(Effect.provideService(McpClient.Transport, transport));
    const { content, isError } = yield* client.callTool({
      tool: new McpSchema.Tool({ name, inputSchema: { type: 'object' } }),
      arguments: input,
    });
    return {
      text: content
        .flatMap((part) => (part.type === 'text' ? [part.text] : []))
        .join('\n'),
      failed: isError === true,
    };
  },
  Effect.scoped,
  Effect.mapError(
    (error) =>
      new ToolError(`Delphi.science did not answer: ${error.message}`, {
        cause: error,
      }),
  ),
  Effect.timeoutOrElse({
    duration: DELPHI_TIMEOUT,
    orElse: () =>
      Effect.fail(
        new ToolError(
          `Delphi.science did not answer within ${Duration.format(DELPHI_TIMEOUT)}.`,
        ),
      ),
  }),
);
