// Third-party imports
import { Effect, Record as EffectRecord, Result, Schema, Struct } from 'effect';
import * as vscode from 'vscode';

// Local imports
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { downloadArXivSource } from '@commands/latex/arXivCommands';
import { cloneOverleafProject } from '@commands/git/gitCommands';
import type { CommentCommandId } from '@frontend/comments/inlineComments';
import { showLoggedMessage } from '@frontend/ui/errorHandlingUtils';
import { MAIN_VIEW_ID } from '@frontend/ui/mainView';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import {
  settingsTabByCommand,
  type CommandId,
} from '@texra/shared/commands/catalog';
import {
  SettingsTargetSchema,
  type SettingsTarget,
} from '@texra/shared/settingsView/settingsTarget';

// Local file imports
import { ProgressViewProvider } from './progressView/ProgressViewProvider';
import { SettingsViewProvider } from './settingsView/SettingsViewProvider';
import type { Sessions, WorkspaceRoots } from '@texra-ai/worldline';
import type { ProcessServices, ScopedFork } from '@texra-ai/worldline/host';
import type {
  TexraProcessRuntime,
  TexraProcessServices,
} from '@texra/controllers/texraProcessLayer';

/** The log channel of the command registration's own failures. */
const REGISTRY_CHANNEL = 'ExtensionCommandRegistry';

/**
 * A command's program. The registration boundary below runs it once and
 * finishes `executeCommand` with its value.
 */
type CommandProgram = Effect.Effect<unknown, Error, TexraProcessServices>;

/**
 * Every extension command but the comment threads' own, which
 * `inlineComments.ts` registers with the thread VS Code passes them. A new
 * catalog row fails the handler map's `satisfies` until its handler is
 * written.
 */
type RegisteredCommandId = Exclude<CommandId, CommentCommandId>;

/**
 * A command's handler: its program, for a command without arguments, or
 * what `definedHandler` builds, which decodes the positional arguments
 * first.
 */
type CommandHandler =
  | (() => CommandProgram)
  | {
      readonly dispatch: (
        rawArgs: readonly unknown[],
      ) => Result.Result<CommandProgram, Schema.SchemaError>;
    };

/**
 * A handler whose positional arguments decode against `argsSchema` before
 * `run` sees them; an argument object carrying a key its schema does not
 * declare is refused, not stripped.
 */
function definedHandler<S extends Schema.Codec<readonly unknown[], unknown>>(
  argsSchema: S,
  run: (...args: [...S['Type']]) => CommandProgram,
): CommandHandler {
  const decode = Schema.decodeUnknownResult(argsSchema, {
    onExcessProperty: 'error',
  });
  return {
    dispatch: (rawArgs) => Result.map(decode(rawArgs), (args) => run(...args)),
  };
}

/**
 * Register every catalog command a folder's window runs, and its views.
 */
export function registerCommands(
  context: vscode.ExtensionContext,
  progressViewProvider: ProgressViewProvider,
  runtime: TexraProcessRuntime,
  /** The activation's run function for VS Code callbacks. */
  fork: ScopedFork<ProcessServices | Sessions>,
  roots: WorkspaceRoots,
): SettingsViewProvider {
  const settingsViewProvider = new SettingsViewProvider(
    context,
    runtime,
    fork,
    roots,
  );

  const settingsTabHandlers = EffectRecord.map(
    settingsTabByCommand,
    (tab) => (): CommandProgram => settingsViewProvider.showSettingsView(tab),
  );

  const handlers = {
    ...settingsTabHandlers,
    // An optional target (`'models/keys'`) lets a caller land on one section.
    'texra.showDashboard': definedHandler(
      Schema.Tuple([Schema.optional(SettingsTargetSchema)]),
      (target?: SettingsTarget) =>
        settingsViewProvider.showSettingsView(target),
    ),
    // New Task is the header's "+": the New-task state into view with the
    // launcher's selections as they are.
    'texra.showMainView': () => progressViewProvider.showLauncher(),
    'texra.auth.chatgpt.signIn': () =>
      settingsViewProvider.signInSubscription('chatgpt'),
    'texra.runSetupAssistant': () => progressViewProvider.window.runSetup,
    'texra.downloadArXivSource': () => downloadArXivSource(roots),
    'texra.openProgressViewInTab': () => progressViewProvider.popOutToEditor(),
    'texra.cloneOverleafProject': () => cloneOverleafProject(roots),
    'texra.showProgressView': () => progressViewProvider.showProgressView(),
    // Without a configuration the command is the composer's shortcut:
    // its Send, in the view the user is in. With one, it starts
    // a fresh run of it on the window's launcher and finishes when the run
    // ends; a configuration that does not decode fails the command with the
    // launch's rejection.
    'texra.execute': definedHandler(
      Schema.Tuple([Schema.optional(Schema.Unknown)]),
      (config?: unknown) =>
        config === undefined
          ? progressViewProvider.submit()
          : decodeLaunchConfig(config).pipe(
              Effect.flatMap(progressViewProvider.window.runValidated),
              Effect.flatMap((run) => run.result),
            ),
    ),
  } as const satisfies Record<RegisteredCommandId, CommandHandler>;

  // A command's arguments are decoded first, and a bad payload is reported
  // and answers `false`. The registered callback is the command's one
  // execution boundary: it returns the program's promise, so VS Code
  // forwards its value and rejection to `executeCommand` callers instead of
  // swallowing a rejection.
  for (const id of Struct.keys(handlers)) {
    const handler: CommandHandler = handlers[id];
    context.subscriptions.push(
      vscode.commands.registerCommand(id, (...rawArgs: unknown[]) => {
        const program =
          typeof handler === 'function'
            ? Result.succeed(handler())
            : handler.dispatch(rawArgs);
        if (Result.isFailure(program)) {
          fork(
            showLoggedMessage(
              `Invalid arguments for command ${id}: ${program.failure.message}`,
            ).pipe(withLogChannel(REGISTRY_CHANNEL)),
          );
          return false;
        }
        return runtime.runPromise(program.success);
      }),
    );
  }

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      MAIN_VIEW_ID,
      progressViewProvider,
      {
        webviewOptions: {
          retainContextWhenHidden: true,
        },
      },
    ),
  );
  return settingsViewProvider;
}
