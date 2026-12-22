import * as vscode from 'vscode';
import { Effect, Fiber, Queue, Schema, Stream } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { vscodeOpener } from '@frontend/hosts/VscodeExternalOpener';
import { vscodeUi } from '@frontend/hosts/VscodeUiHost';
import { executeVscodeCommand } from '@frontend/system/commandUtils';
import { openFileInEditor } from '@frontend/vscode/vscodeEditor';
import { scopedDisposable } from '@frontend/vscode/vscodeEvents';
import { signInWithSubscription } from '@frontend/auth/subscriptionSignIn';
import { fromHost } from '@texra/controllers/session/hostCallFailure';
import type { SubscriptionProviderId } from '@texra/controllers/modelAccess/subscriptionProviders';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import { BundledViewContentProvider } from '../common/webview/BundledViewContentProvider';
import { SettingsClientEnvelopeSchema } from '@texra/shared/settingsView/settingsViewMessages';
import { makeSettingsViewBody } from '@texra/controllers/settingsView/settingsViewBody';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type {
  ProcessRuntime,
  ProcessServices,
  ScopedFork,
} from '@texra-ai/worldline/host';

const CHANNEL = 'SettingsViewProvider';

/** The open settings panel. */
interface SettingsPanel {
  readonly view: vscode.WebviewPanel;
  /** The page asked for last, held until the panel's view takes it. */
  readonly targets: Queue.Queue<SettingsTarget>;
}

export class SettingsViewProvider {
  public static readonly viewType = 'texra.settingsView';
  private panel?: SettingsPanel;
  private readonly contentProvider: BundledViewContentProvider;
  private readonly body: Effect.Success<
    ReturnType<typeof makeSettingsViewBody>
  >;

  /** The activation's run function: the panel's callbacks start their work
   *  there, and the activation's close ends it. */
  private readonly fork: ScopedFork<ProcessServices>;
  constructor(
    context: vscode.ExtensionContext,
    runtime: ProcessRuntime,
    fork: ScopedFork<ProcessServices>,
    roots: WorkspaceRoots,
  ) {
    this.fork = fork;
    this.contentProvider = new BundledViewContentProvider(
      context,
      'TeXRA Settings',
      'settingsView',
    );
    this.body = runtime.runSync(
      makeSettingsViewBody({
        roots,
        fork,
        bindings: {
          dialogs: vscodeUi,
          externalOpener: vscodeOpener,
          openPath: (filePath) => Effect.asVoid(openFileInEditor(filePath)),
          openDirectory: (directory) =>
            executeVscodeCommand('revealFileInOS', vscode.Uri.file(directory)),
          signInSubscription: (providerId, account) =>
            signInWithSubscription(roots, providerId, account),
          runInTerminal: (name, command) =>
            Effect.sync(() => {
              const terminal = vscode.window.createTerminal({ name });
              terminal.show();
              terminal.sendText(command);
            }),
        },
      }),
    );

    // One fiber owns the followers: the activation's close interrupts them all.
    fork(this.body.follow.pipe(withLogChannel(CHANNEL)));
  }

  /**
   * Sign in to a subscription provider from a command, not the webview,
   * through the same program the Models page's sign-in button runs, so the
   * command palette gets the status round-trip and credential refresh tail.
   */
  public signInSubscription(providerId: SubscriptionProviderId) {
    return this.body.signInSubscription(providerId);
  }

  /**
   * Create and show the webview panel (for command palette activation)
   * @param tab Optional page, or `page/section`, to switch to after showing
   */
  public readonly showSettingsView = Effect.fn(
    'SettingsViewProvider.showSettingsView',
  )({ self: this }, function* (tab?: SettingsTarget): Effect.fn.Return<
    void,
    Error,
    ProcessServices
  > {
    let { panel } = this;
    if (panel) {
      panel.view.reveal(vscode.ViewColumn.One);
      yield* this.body.changed('view');
    } else {
      const targets = yield* Queue.sliding<SettingsTarget>(1);
      const view = vscode.window.createWebviewPanel(
        SettingsViewProvider.viewType,
        'TeXRA Settings',
        vscode.ViewColumn.One,
        {
          enableScripts: true,
          retainContextWhenHidden: true,
          localResourceRoots: this.contentProvider.localResourceRoots,
        },
      );
      view.iconPath = new vscode.ThemeIcon('gear');
      panel = this.panel = { view, targets };
      const serving = this.fork(this.servePanel(panel));
      view.onDidDispose(() => {
        this.panel = undefined;
        this.fork(Fiber.interrupt(serving));
      });
    }
    if (tab !== undefined) Queue.offerUnsafe(panel.targets, tab);
  });

  /** Serve the panel's view the settings procedures and render its HTML,
   *  until interrupted. */
  private readonly servePanel = ({
    view: { webview },
    targets,
  }: SettingsPanel) =>
    Effect.gen({ self: this }, function* () {
      const receive = yield* this.body.serve(
        (message) =>
          Effect.suspend(() =>
            // Closing the panel ends its calls, whose answers nobody reads.
            this.panel?.view.webview === webview
              ? fromHost('webview.postMessage', () =>
                  webview.postMessage(message),
                )
              : Effect.void,
          ).pipe(
            Effect.asVoid,
            Effect.catch((error) =>
              Effect.logWarning(
                `Posting a ${message.message._tag} message failed: ${error.message}`,
              ),
            ),
          ),
        Stream.fromQueue(targets),
      );
      yield* scopedDisposable(() =>
        webview.onDidReceiveMessage((raw) => {
          this.fork(
            Schema.decodeUnknownEffect(SettingsClientEnvelopeSchema)(raw).pipe(
              Effect.flatMap(({ client, message }) => receive(client, message)),
              Effect.catch((error) =>
                Effect.logWarning(
                  `Dropped a malformed settings message: ${error.message}`,
                ),
              ),
              withLogChannel(CHANNEL),
            ),
          );
        }),
      );
      // The template is read off this tick (it never fails: a failed render
      // is a reported error page).
      yield* this.contentProvider.render(webview, (html) => {
        webview.html = html;
      });
      return yield* Effect.never;
    }).pipe(Effect.scoped, withLogChannel(CHANNEL));
}
