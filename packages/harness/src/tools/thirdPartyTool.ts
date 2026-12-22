/**
 * What the host imposes on a tool whose code it did not write, an MCP
 * server's (`@tools/mcp/mcpServer`) or a native plugin's
 * (`@tools/nativePlugins`), whatever the tool declares: each call is a
 * command the loop's one guard puts to the session's approval policy, and a
 * call still running at {@link THIRD_PARTY_CALL_TIMEOUT} is stopped and
 * answers an error ({@link thirdPartyTool}). Its result is stored within the
 * result size cap and states no fact that steers the run itself: those are
 * the host's own tools'.
 */
import { Duration, Effect } from 'effect';

import type { PluginToolServices } from '@agent/runtime/ToolServices';
import type { ToolResult } from '@shared/schemas';
import type { ITool } from '@tools/core/ToolTypes';
import { errorResult } from '@tools/core/result';
import { capToolResultText } from '@tools/core/toolResultText';

/** `result` as the host stores it: its text within the cap every tool
 *  result takes, since another program wrote it, without words given as the
 *  person's, and without the facts that steer the run, which only the
 *  host's own tools state: the turn's end, a structured output
 *  (`submit_output`, which validates it and takes one per run), a context
 *  replacement (the `context` tool, which checks its range) and queued
 *  messages it answers. */
const asStored = ({
  userInstruction: _instruction,
  ...result
}: ToolResult): ToolResult => {
  if (result.status !== 'executed')
    return { ...result, error: capToolResultText(result.error) };
  const {
    endTurn: _end,
    submitsOutput: _output,
    contextEdit: _edit,
    consumedFollowUps: _answered,
    output,
    ...stated
  } = result;
  return output === undefined
    ? stated
    : { ...stated, output: capToolResultText(output) };
};

/** How long a third-party tool's call may run. */
export const THIRD_PARTY_CALL_TIMEOUT = Duration.seconds(60);

/**
 * `tool` as the host runs it, `what` naming it. Each call is a command
 * spelled by `text`: no standing grant answers it but `all`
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
    'definition' | 'hostCapability' | 'call'
  >,
): ITool<Error, PluginToolServices> => ({
  ...tool,
  command: { text, cwd: 'unknown' },
  call: (input) =>
    tool.call(input).pipe(
      Effect.map(asStored),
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
