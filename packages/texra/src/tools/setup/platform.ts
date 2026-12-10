/**
 * VS Code-free platform adapter for setup tools.
 *
 * Setup tools live in the app's VS Code-free zone. Each reads its
 * credentials from the `Secrets` service directly; hosts provide only the
 * capabilities that actually vary, as the `SetupPlatform` service.
 *
 * Keep this interface narrow — add methods only when a setup tool needs them.
 */

// Third-party imports
import { Context, type Effect, Schema } from 'effect';

// Local imports
import type { HostFailed } from '@texra/hosts/uiHosts';

export interface TerminalRunRequest {
  name: string;
  command: string;
  /** Hard cap on how long to wait for captured execution. */
  timeoutMs: number;
}

/** How many characters of a terminal run's output a host keeps: its tail. */
export const TERMINAL_OUTPUT_MAX_CHARS = 12_000;

export interface TerminalRunResult {
  /** Undefined when the host cannot observe the command exit code. */
  exitCode: number | undefined;
  /** ANSI-stripped, length-capped tail of command output when available. */
  output: string;
  /**
   * Why the output could not be captured, in whole or in part; absent when
   * `output` is everything the command printed (up to the cap). `output` then
   * holds whatever was read before the loss, which may be nothing.
   */
  outputLost?: string;
  timedOut: boolean;
}

/**
 * Why an integrated-terminal run never produced a result.
 *
 * Read off what the one implementation
 * (`packages/extension/src/frontend/setupTerminalRunner.ts`) can raise:
 * the host refusing to open or reveal a terminal, and the shell execution
 * itself faulting once a terminal exists. Neither a non-zero exit code nor
 * a timeout is a failure — both are reported in {@link TerminalRunResult},
 * as they were before this port was typed.
 */
const TerminalRunFailureReasonSchema = Schema.Literals([
  'terminal-unavailable',
  'execution-failed',
]);

/**
 * The one failure of a terminal run. Callers match the tag and read
 * `reason` instead of a message, so "this host would not give us a
 * terminal" and "the command's shell execution faulted" stay
 * distinguishable at the call site.
 */
export class TerminalRunFailed extends Schema.TaggedError<TerminalRunFailed>()(
  'TerminalRunFailed',
  {
    reason: TerminalRunFailureReasonSchema,
    message: Schema.String,
    command: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/**
 * Per-command surface. The member is an `Effect`: a command the host
 * dispatched and rejected (the VS Code host's own `executeCommand`) reaches
 * the setup tool as the host's {@link HostFailed} rather than as `unknown`,
 * and interrupting the fiber abandons the wait instead of holding an
 * uninterruptible region open. A host with no command surface leaves
 * `commands` undefined instead of raising, and the tool reports that
 * absence itself.
 */
interface SetupCommandAdapter {
  /** Runs the command with no arguments: the tool passes none, so no
   *  credential the model wrote reaches the host. */
  invoke(commandId: string): Effect.Effect<void, HostFailed>;
}

/** Host-varying setup capabilities. */
export interface SetupPlatformShape {
  /** VS Code-only command invocation. */
  commands?: SetupCommandAdapter;
  /**
   * VS Code integrated-terminal execution: the surface the setup agent uses
   * for commands the captured-stdio `bash` tool cannot handle (`sudo`
   * password prompts, other interactive TTY prompts, anything the user must
   * type into). An implementation should prefer VS Code's stable
   * `Terminal.shellIntegration` API (since 1.93) so the agent reads back an
   * exit code and output; without it the run may answer an `undefined` exit
   * code and empty output, which the caller treats as "user interrupted".
   *
   * The member is an `Effect`: a host fault reaches the setup tool as
   * {@link TerminalRunFailed} rather than as `unknown`, and interrupting the
   * fiber abandons the wait instead of holding it open.
   */
  terminal?: (
    request: TerminalRunRequest,
  ) => Effect.Effect<TerminalRunResult, TerminalRunFailed>;
}

/**
 * The host's setup capabilities as an Effect service
 * (`'@texra-ai/texra/tools/SetupPlatform'`), served by the setup plugin's process layer
 * over what the host passes `texraPlugins`; a setup tool reads it with
 * `yield* SetupPlatform`.
 */
export class SetupPlatform extends Context.Service<
  SetupPlatform,
  SetupPlatformShape
>()('@texra-ai/texra/tools/SetupPlatform') {}

/** Which host the setup agent runs in, as the host names itself to
 *  `texraPlugins`; the environment probe reports it. */
export class SetupHost extends Context.Service<
  SetupHost,
  'vscode' | 'desktop' | 'cli'
>()('@texra-ai/texra/tools/SetupHost') {}
