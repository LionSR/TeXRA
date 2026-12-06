// Third-party imports
import { type Effect, Schema } from 'effect';

/** How a diff is named: the title its view shows, and the path the
 *  desktop's Review pane files it under. */
export interface DiffLabel {
  readonly title: string;
  readonly displayPath: string;
}

/**
 * A host capability failed on a channel its caller has no other tag for: a
 * message or dialog the host's own machinery would not show (VS Code's
 * `window.show*Message`, the desktop's `dialog.showMessageBox` when the window
 * it is anchored to is gone), a URL or path the operating system would not
 * open, a promise-faced host API that rejected. `member` names the call, so
 * a report says what failed; `message` is the failure's own text, so a
 * surface that renders only the message shows it unchanged; `cause` is the
 * value it failed with, so a host that classifies a failure reads that
 * rather than this wrapper.
 *
 * A user who dismisses a prompt or ignores a message is not a failure: that
 * is an answer (`undefined`, `false`) or the absence of one. The CLI's
 * notices and Ink dialogs are its own, so it raises this tag only where it
 * calls the platform.
 */
export class HostFailed extends Schema.TaggedError<HostFailed>()('HostFailed', {
  member: Schema.String,
  message: Schema.String,
  cause: Schema.Defect(),
}) {}

/**
 * Open a URL in the host's default browser. The member is an `Effect`, so a
 * host that could not open it reaches the caller as {@link HostFailed}
 * rather than as `unknown`. Neither VS Code's `env.openExternal` nor
 * Electron's `shell.openExternal` has a cancellation channel, so an
 * interrupted fiber detaches from the wait — the foreign-API limitation the
 * port retains. The desktop's shell-facing fan-out behind this port is
 * Effect-typed too, so the composition root only words the failure and
 * crosses no promise to reach it.
 */
export interface ExternalOpener {
  openExternal(url: string): Effect.Effect<void, HostFailed>;
}

/**
 * The failure of a browser open, as every host words it: the address by its
 * origin alone, and the host's `reason` with every word that names the
 * URL's host replaced by that origin. A sign-in link's path or query can
 * carry a code, and this message reaches the log and the notice the caller
 * shows.
 */
export function externalOpenFailed(
  url: string,
  member: string,
  reason: string,
  cause: unknown,
): HostFailed {
  const parsed = URL.parse(url);
  const address =
    parsed === null
      ? 'the link'
      : parsed.origin === 'null'
        ? `a ${parsed.protocol} link`
        : parsed.origin;
  // A host may echo the URL re-serialized (a trailing slash, re-encoded
  // query, quotes), so every word naming its host goes, not only the exact
  // string.
  const host = parsed?.host ?? '';
  const scrubbed = reason
    .replaceAll(url, address)
    .split(/(\s+)/)
    .map((word) => (host !== '' && word.includes(host) ? address : word))
    .join('');
  return new HostFailed({
    member,
    message: `Could not open ${address} in the default browser: ${scrubbed}`,
    cause,
  });
}

/** How much a notice matters to the user. */
export type NoticeLevel = 'info' | 'warning' | 'error';

/** A modal question that names the action it confirms. */
export interface ConfirmQuestion {
  readonly message: string;
  /** The confirm button's label: the action, never a content-free "OK". */
  readonly action: string;
  readonly detail?: string;
}

/** One line of text the user types. */
export interface InputField {
  readonly prompt: string;
  readonly placeholder?: string;
  /** Mask what is typed (an API key, a token). */
  readonly secret?: boolean;
}

/**
 * The host's dialogs, in the app's words: a notice nobody answers, a modal
 * confirmation, and a text input.
 *
 * Every member is an `Effect`. A notice never fails: a host that could not
 * show it logs the cause at warn, since a run or a page must not fail
 * because a toast did not appear. It finishes once the host was asked to
 * show it, never when the person dismisses it, so no caller forks it. A
 * confirmation or an input the host could not present fails with
 * {@link HostFailed}; the user's own answer, a dismissal included, is a value.
 * Interrupting the fiber that waits on an input closes it where the host has
 * a cancellation channel (VS Code's input box) and detaches from it where it
 * has none (native message boxes).
 */
export interface Dialogs {
  notify(level: NoticeLevel, message: string): Effect.Effect<void>;
  /** `false` on cancel. */
  confirm(question: ConfirmQuestion): Effect.Effect<boolean, HostFailed>;
  /** `undefined` on cancel. */
  input(field: InputField): Effect.Effect<string | undefined, HostFailed>;
}
