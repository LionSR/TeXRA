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
import { Context, type Effect } from 'effect';

// Local imports
import type { HostFailed } from '@texra/hosts/uiHosts';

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
