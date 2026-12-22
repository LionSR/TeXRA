// Third-party imports
import { Effect } from 'effect';
import * as vscode from 'vscode';

// Local imports
import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  fromHost,
  hostFailed,
} from '@texra/controllers/session/hostCallFailure';
import {
  HostFailed,
  type ConfirmQuestion,
  type Dialogs,
  type InputField,
  type NoticeLevel,
} from '@texra/hosts/uiHosts';

/**
 * Each entry calls through `vscode.window` at call time rather than holding
 * the function it read at import: the message keeps its receiver, and a host
 * that swaps the window surface (a test double, a reloaded API) is the one
 * that answers the call.
 */
const SHOW_OF_LEVEL: Record<
  NoticeLevel,
  (
    message: string,
    options: vscode.MessageOptions,
    ...items: vscode.MessageItem[]
  ) => Thenable<vscode.MessageItem | undefined>
> = {
  info: (message, options, ...items) =>
    vscode.window.showInformationMessage(message, options, ...items),
  warning: (message, options, ...items) =>
    vscode.window.showWarningMessage(message, options, ...items),
  error: (message, options, ...items) =>
    vscode.window.showErrorMessage(message, options, ...items),
};

/** What an answerable message takes, in VS Code's `MessageOptions` words:
 *  its buttons' labels, and the one VS Code also answers for Escape. */
interface MessageOptions<T extends string> {
  readonly items: readonly T[];
  readonly closeLabel?: T;
  readonly detail?: string;
  readonly modal?: boolean;
}

/**
 * A cancellable VS Code call the calling fiber owns — a quick pick, an input
 * box, a language server request: the token source is disposed on every
 * path — the answer, a host fault, and interruption — and an interrupt
 * cancels it, which is what closes a list or box the user never answered.
 */
export const withCancellationToken = <A, E>(
  show: (token: vscode.CancellationToken) => Thenable<A>,
  failed: (cause: unknown) => E,
): Effect.Effect<A, E> =>
  Effect.acquireUseRelease(
    Effect.sync(() => new vscode.CancellationTokenSource()),
    (tokens) =>
      Effect.tryPromise({
        try: async () => show(tokens.token),
        catch: failed,
      }).pipe(Effect.onInterrupt(() => Effect.sync(() => tokens.cancel()))),
    (tokens) => Effect.sync(() => tokens.dispose()),
  );

/** One line of text in a box; an interruption closes the box. */
export const inputBox = (
  options: vscode.InputBoxOptions,
): Effect.Effect<string | undefined, HostFailed> =>
  withCancellationToken(
    (token) => vscode.window.showInputBox(options, token),
    (cause) => hostFailed('inputBox', cause, 'Could not show the input box'),
  );

/**
 * VS Code's message and dialog surfaces behind the host-neutral
 * {@link Dialogs}, plus the message with buttons only VS Code's own
 * modules ask (`ask`).
 *
 * Every member ends in one of the three `vscode.window.show*Message` calls
 * (`showMessage`), except the input box. Notifications and modal message
 * boxes have no cancellation channel in the VS Code API, so an interrupted
 * fiber detaches from them and the dialog stays on screen until the user
 * dismisses it. The input box takes a `CancellationToken`, so an interrupted
 * `input` closes the box the run opened instead of leaving it waiting for
 * an answer nobody will read.
 */
class VscodeUiHost implements Dialogs {
  /** Asked of VS Code, the notice is done: a toast answers only when it is
   *  dismissed, which nobody waits for. */
  notify(level: NoticeLevel, message: string): Effect.Effect<void> {
    return this.showMessage(level, message, { items: [] }).pipe(
      Effect.catch((failure) =>
        Effect.logWarning(
          `Could not show notification (${failure.message}): ${message}`,
        ).pipe(withLogChannel('VscodeUiHost')),
      ),
      Effect.forkDetach,
      Effect.asVoid,
    );
  }

  /** A message with buttons, which only VS Code's own modules ask; the label
   *  chosen, or `undefined` when dismissed. */
  ask<T extends string = string>(
    level: NoticeLevel,
    message: string,
    options: MessageOptions<T>,
  ): Effect.Effect<T | undefined, HostFailed> {
    return this.showMessage(level, message, options);
  }

  /** A modal warning carrying the action and Cancel. */
  confirm(question: ConfirmQuestion): Effect.Effect<boolean, HostFailed> {
    return this.showMessage('warning', question.message, {
      detail: question.detail,
      modal: true,
      items: [question.action, 'Cancel'],
      closeLabel: 'Cancel',
    }).pipe(
      Effect.mapError(
        (failure) =>
          new HostFailed({
            member: 'confirm',
            message: 'Could not show the confirmation dialog.',
            cause: failure.cause,
          }),
      ),
      Effect.map((selected) => selected === question.action),
    );
  }

  /** Ask for one line of text. */
  input(field: InputField): Effect.Effect<string | undefined, HostFailed> {
    return inputBox({
      prompt: field.prompt,
      placeHolder: field.placeholder,
      password: field.secret,
      // A secret pasted from another window must not dismiss the box.
      ignoreFocusOut: true,
    });
  }

  /** The one wrap of `vscode.window.show*Message` this host holds. */
  private showMessage<T extends string>(
    level: NoticeLevel,
    message: string,
    options: MessageOptions<T>,
  ): Effect.Effect<T | undefined, HostFailed> {
    return fromHost(`window.show ${level} message`, async () =>
      SHOW_OF_LEVEL[level](
        message,
        { detail: options.detail, modal: options.modal },
        ...options.items.map((title) => ({
          title,
          isCloseAffordance: title === options.closeLabel,
        })),
      ),
    ).pipe(
      Effect.map((selected) =>
        options.items.find((item) => item === selected?.title),
      ),
    );
  }
}

/**
 * The process's one instance. The host holds no state — every member reads
 * `vscode.window` at call time — so the surfaces that present on it share
 * this rather than each constructing a copy of the same empty object.
 */
export const vscodeUi = new VscodeUiHost();

/** `text` on the system clipboard. */
export const copyText = (text: string): Effect.Effect<void, HostFailed> =>
  fromHost('clipboard.writeText', () => vscode.env.clipboard.writeText(text));

/** A notice with one button per label: the `ask` the app's window notices
 *  take (`windowNotices`). */
export const askNotice = (
  level: NoticeLevel,
  message: string,
  labels: readonly string[],
): Effect.Effect<string | undefined, HostFailed> =>
  vscodeUi.ask(level, message, { items: labels });
