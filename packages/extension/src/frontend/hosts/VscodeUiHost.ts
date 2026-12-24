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
  type Dialogs,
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
 * A message with one button per label; the label chosen, or `undefined` when
 * dismissed. `closeLabel` is the button VS Code also answers for Escape.
 */
const ask = <T extends string>(
  level: NoticeLevel,
  message: string,
  labels: readonly T[],
  box: {
    readonly closeLabel?: T;
    readonly detail?: string;
    readonly modal?: boolean;
  } = {},
): Effect.Effect<T | undefined, HostFailed> =>
  fromHost(`window.show ${level} message`, async () =>
    SHOW_OF_LEVEL[level](
      message,
      { detail: box.detail, modal: box.modal },
      ...labels.map((title) => ({
        title,
        isCloseAffordance: title === box.closeLabel,
      })),
    ),
  ).pipe(
    Effect.map((selected) => labels.find((label) => label === selected?.title)),
  );

/**
 * VS Code's message and dialog surfaces behind the host-neutral
 * {@link Dialogs}, plus the message with buttons only VS Code's own
 * modules ask (`ask`).
 *
 * Notifications and modal message boxes have no cancellation channel in the
 * VS Code API, so an interrupted fiber detaches from them and the dialog
 * stays on screen until the user dismisses it. The input box takes a
 * `CancellationToken`, so an interrupted `input` closes the box the run
 * opened instead of leaving it waiting for an answer nobody will read.
 */
export const vscodeUi = Object.freeze({
  ask,
  /** Asked of VS Code, the notice is done: a toast answers only when it is
   *  dismissed, which nobody waits for. */
  notify: (level, message) =>
    ask(level, message, []).pipe(
      Effect.catch((failure) =>
        Effect.logWarning(
          `Could not show notification (${failure.message}): ${message}`,
        ).pipe(withLogChannel('VscodeUiHost')),
      ),
      Effect.forkDetach,
      Effect.asVoid,
    ),
  /** A modal warning carrying the action and Cancel. */
  confirm: ({ message, detail, action }) =>
    ask('warning', message, [action, 'Cancel'], {
      detail,
      modal: true,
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
      Effect.map((selected) => selected === action),
    ),
  input: (field) =>
    inputBox({
      prompt: field.prompt,
      placeHolder: field.placeholder,
      password: field.secret,
      // A secret pasted from another window must not dismiss the box.
      ignoreFocusOut: true,
    }),
} satisfies Dialogs & { readonly ask: typeof ask });

/** `text` on the system clipboard. */
export const copyText = (text: string): Effect.Effect<void, HostFailed> =>
  fromHost('clipboard.writeText', () => vscode.env.clipboard.writeText(text));
