/**
 * What the host imposes on a tool whose code it did not write, an MCP
 * server's (`@tools/mcp/mcpServer`) or a native plugin's
 * (`@tools/nativePlugins`), whatever the tool declares: each call is a
 * command the loop's one guard puts to the session's approval policy, and a
 * call still running at {@link THIRD_PARTY_CALL_TIMEOUT} is stopped and
 * answers an error ({@link thirdPartyTool}).
 */
import { Duration, Effect } from 'effect';

import type { PluginToolServices } from '@agent/runtime/ToolServices';
import type { ITool } from '@tools/core/ToolTypes';
import { errorResult } from '@tools/core/result';

/** How long a third-party tool's call may run. */
export const THIRD_PARTY_CALL_TIMEOUT = Duration.seconds(60);

/**
 * `tool` as the host runs it, `what` naming it. Each call is a command
 * spelled by `text`: no standing grant answers it but the delegated-work one
 * (it is never the shell's), and the prompt names no directory, as the host
 * cannot say where the call acts. A call still running at the deadline is
 * stopped and answers that `what` did not finish; a call that never yields
 * to the event loop is not stopped.
 */
export const thirdPartyTool = (
  what: string,
  text: (input: unknown) => string,
  tool: Pick<
    ITool<Error, PluginToolServices>,
    'definition' | 'replay' | 'hostCapability' | 'call'
  >,
): ITool<Error, PluginToolServices> => ({
  ...tool,
  command: { text, cwd: 'unknown' },
  call: (input) =>
    tool.call(input).pipe(
      Effect.timeoutOrElse({
        duration: THIRD_PARTY_CALL_TIMEOUT,
        orElse: () =>
          Effect.succeed(
            errorResult(
              `${what} did not finish within ${Duration.format(THIRD_PARTY_CALL_TIMEOUT)}.`,
            ),
          ),
      }),
    ),
});
