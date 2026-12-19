// Third-party imports
import { Effect, Record as EffectRecord, Result, Schema, Struct } from 'effect';
import * as vscode from 'vscode';

// Local imports
import { API_KEY_PROVIDER_IDS, type ApiKeyProviderId } from '@texra-ai/llm';
import { sessionFsLayer } from '@texra-ai/worldline/host';
import {
  withLogChannel,
  type StorageFs,
  type WorkspaceFs,
} from '@texra-ai/worldline/plugins';
import { downloadArXivSource } from '@commands/latex/arXivCommands';
import { confirmCleanBuild } from '@commands/housekeeping/cleanCommands';
import { createSampleProject } from '@commands/system/sampleProjectCommands';
import { setApiKey, removeApiKey } from '@commands/api/apiKeyCommands';
import {
  handleIndentCurrentTeX,
  handleFixCompilation,
  handleGetTeXCount,
} from '@commands/latex/latexCommands';
import { handleCompileTikzFigures } from '@commands/latex/figCommands';
import { cloneOverleafProject } from '@commands/git/gitCommands';
import { openGettingStarted } from '@commands/system/walkthroughCommands';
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
 * A command's program. The registration boundary below runs it once, over
 * the window's rooted filesystems, and finishes `executeCommand` with its
 * value.
 */
type CommandProgram = Effect.Effect<
  unknown,
  Error,
  TexraProcessServices | WorkspaceFs | StorageFs
>;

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

/** `texra.setApiKey`, optionally naming the provider to start on: one row
 *  for the folder's window and the window without one. */
export const setApiKeyHandler = (roots: WorkspaceRoots) =>
  definedHandler(
    Schema.Tuple([Schema.optional(Schema.Literals(API_KEY_PROVIDER_IDS))]),
    (provider?: ApiKeyProviderId) => setApiKey(roots, provider),
  );

/**
 * Register a table of catalog commands against `vscode.commands`. A
 * command's arguments are decoded first, and a bad payload is reported and
 * answers `false`. The registered callback is the command's one execution
 * boundary: it runs the handler's program over the window's rooted
 * filesystems and returns that promise, so VS Code forwards the program's
 * value and rejection to `executeCommand` callers instead of swallowing a
 * rejection.
 */
export function registerHandlers(
  context: vscode.ExtensionContext,
  runtime: TexraProcessRuntime,
  fork: ScopedFork<ProcessServices | Sessions>,
  roots: WorkspaceRoots,
  handlers: Partial<Record<RegisteredCommandId, CommandHandler>>,
): void {
  for (const id of Struct.keys(handlers)) {
    const handler = handlers[id];
    if (handler === undefined) continue;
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
        return runtime.runPromise(
          Effect.provide(program.success, sessionFsLayer(roots)),
        );
      }),
    );
  }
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
    'texra.cleanBuild': () => confirmCleanBuild,
    'texra.auth.chatgpt.signIn': () =>
      settingsViewProvider.signInSubscription('chatgpt'),
    'texra.runSetupAssistant': () => progressViewProvider.window.runSetup,
    'texra.openGettingStarted': () => openGettingStarted(context.extension.id),
    'texra.createSampleProject': createSampleProject,
    'texra.downloadArXivSource': () => downloadArXivSource(roots),
    'texra.openProgressViewInTab': () => progressViewProvider.popOutToEditor(),
    'texra.indentCurrentTeX': () => handleIndentCurrentTeX(roots),
    'texra.fixCompilation': () =>
      handleFixCompilation(roots, progressViewProvider.window.runValidated),
    'texra.getTeXCount': () => handleGetTeXCount(roots),
    'texra.compileTikzFigures': () => handleCompileTikzFigures(roots),
    'texra.cloneOverleafProject': () => cloneOverleafProject(),
    'texra.removeApiKey': () => removeApiKey(roots),
    'texra.showProgressView': () => progressViewProvider.showProgressView(),
    'texra.setApiKey': setApiKeyHandler(roots),
    // Without a configuration the command is the composer's accelerator
    // (Cmd+Alt+E): its Send, in the view the user is in. With one, it starts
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

  registerHandlers(context, runtime, fork, roots, handlers);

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
