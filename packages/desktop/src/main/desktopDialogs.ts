// A window's native dialogs. A dialog a project's run raised names that
// project, since the window may be showing another.

import {
  BrowserWindow,
  dialog,
  type MessageBoxOptions,
  type OpenDialogOptions,
} from 'electron';
import { Effect, Predicate, type Scope } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { fromHost } from '@texra/controllers/session/hostCallFailure';
import type { OpenFilesDialog } from '@texra/controllers/session/launcherFilePicker';
import { TRANSCRIPT_EXPORT_COPY } from '@ui/copy/transcriptExport';
import type {
  HostFailed,
  ConfirmQuestion,
  NoticeLevel,
} from '@texra/hosts/uiHosts';
import { DISCARD_CHANGES_COPY } from '../shared/discardChangesCopy.js';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';
import type { DesktopSpawn } from './desktopWindows.js';

// A native sheet can reveal even an offscreen parent. Without a display,
// record notices and leave every question unanswered, including defaults.
const native = DESKTOP_HEADLESS ? undefined : dialog;

/** The project as the title where the platform draws one, and as a line of
 *  detail on macOS, which draws none. */
function inProject(project: string | undefined, detail?: string) {
  if (project === undefined) return { detail };
  return {
    title: project,
    detail: [detail, `Project: ${project}`]
      .filter(Predicate.isNotUndefined)
      .join('\n\n'),
  };
}

interface MessageBox<T> {
  readonly type: NonNullable<MessageBoxOptions['type']>;
  readonly message: string;
  readonly detail?: string;
  /** The project the box is about, shown as its title. */
  readonly project?: string;
  /** The answers, one button each. The default button is the one marked
   *  `default`, else the closing button. */
  readonly choices: readonly {
    readonly label: string;
    readonly value: T;
    readonly default?: true;
  }[];
  /** The closing button's label, after the choices; a box with no choices
   *  and no label shows the platform's own OK. */
  readonly close?: string;
}

/**
 * Ask the user to pick one of `box.choices`, answering its value, or
 * `undefined` when they close the box. The box sits on `parent`; one with no
 * window of its own (a startup warning) sits on the focused window, else any
 * open one, else on none.
 */
export function choose<T>(
  parent: BrowserWindow | undefined,
  box: MessageBox<T>,
): Effect.Effect<T | undefined, HostFailed> {
  if (!native) {
    const log =
      box.type === 'error'
        ? Effect.logError
        : box.type === 'warning'
          ? Effect.logWarning
          : Effect.logInfo;
    return log(box.message).pipe(
      withLogChannel('desktop'),
      Effect.as(undefined),
    );
  }
  const { choices } = box;
  const closeId = choices.length;
  const defaultIndex = choices.findIndex((choice) => choice.default);
  const options: MessageBoxOptions = {
    type: box.type,
    message: box.message,
    ...inProject(box.project, box.detail),
    ...((choices.length > 0 || box.close !== undefined) && {
      buttons: [...choices.map((choice) => choice.label), box.close ?? 'OK'],
      defaultId: defaultIndex === -1 ? closeId : defaultIndex,
      cancelId: closeId,
    }),
  };
  return fromHost(
    'dialog.showMessageBox',
    () => {
      const window =
        parent ??
        BrowserWindow.getFocusedWindow() ??
        BrowserWindow.getAllWindows().find((open) => !open.isDestroyed());
      return window
        ? native.showMessageBox(window, options)
        : native.showMessageBox(options);
    },
    `A desktop ${box.type} dialog could not be shown`,
  ).pipe(Effect.map(({ response }) => choices[response]?.value));
}

/** A box with nothing to answer, finished when the user closes it. One that
 *  cannot be shown is logged at warn with what it said. */
const notice = (
  parent: BrowserWindow | undefined,
  type: NoticeLevel,
  message: string,
  project?: string,
): Effect.Effect<void> =>
  choose(parent, { type, message, project, choices: [] }).pipe(
    Effect.catch((error) =>
      Effect.logWarning(`${error.message}: ${message}`).pipe(
        withLogChannel('desktop'),
      ),
    ),
    Effect.asVoid,
  );

/** Show a box with nothing to answer on a fiber of `scope`, without waiting
 *  for the user; once `scope` has closed a notice starts nothing. */
export const noticeIn =
  (scope: Scope.Scope) =>
  (type: 'info' | 'warning', message: string): Effect.Effect<void> =>
    notice(undefined, type, message).pipe(Effect.forkIn(scope), Effect.asVoid);

export function createDesktopDialogs(
  window: BrowserWindow,
  /** The window's fibers, where a notice waits for its dismissal. */
  spawn: DesktopSpawn,
) {
  const open = (options: OpenDialogOptions) =>
    native
      ? fromHost('dialog.showOpenDialog', () =>
          native.showOpenDialog(window, options),
        ).pipe(
          Effect.map(({ canceled, filePaths }) =>
            canceled ? undefined : filePaths,
          ),
        )
      : Effect.succeed(undefined);

  /** A message box nobody answers or waits for, held by the window; once
   *  the window's scope has closed a notice starts nothing. */
  const notify = (
    level: NoticeLevel,
    message: string,
    project?: string,
  ): Effect.Effect<void> =>
    Effect.sync(() => spawn(notice(window, level, message, project)));
  return {
    notify,
    /** Closing the window is synchronous and must never discard by default. */
    confirmDiscard: (): boolean =>
      native?.showMessageBoxSync(window, {
        type: 'warning',
        buttons: [DISCARD_CHANGES_COPY.keep, DISCARD_CHANGES_COPY.discard],
        defaultId: 0,
        cancelId: 0,
        title: 'Unsaved changes',
        message: DISCARD_CHANGES_COPY.question,
        detail: 'Your unsaved edits will be lost.',
      }) === 1,
    pickFolder: (title: string, defaultPath: string) =>
      open({ title, defaultPath, properties: ['openDirectory'] }).pipe(
        Effect.map((paths) => paths?.[0]),
      ),
    openFiles: (({ title, defaultPath, filters }) =>
      open({
        title,
        defaultPath,
        filters: filters.map(({ name, extensions }) => ({
          name,
          extensions: [...extensions],
        })),
        properties: ['openFile', 'multiSelections'],
      })) satisfies OpenFilesDialog,
    pickLogPath: native
      ? fromHost(
          'dialog.showSaveDialog',
          () =>
            native.showSaveDialog(window, {
              title: 'Export TeXRA Desktop Log',
              defaultPath: 'texra-desktop-log.txt',
              filters: [{ name: 'Text Logs', extensions: ['txt', 'log'] }],
            }),
          'The save dialog could not be shown',
        ).pipe(
          Effect.map(({ canceled, filePath }) =>
            canceled ? undefined : filePath,
          ),
        )
      : Effect.succeed(undefined),
    confirm: (question: ConfirmQuestion): Effect.Effect<boolean, HostFailed> =>
      choose(window, {
        type: 'warning',
        message: question.message,
        detail: question.detail,
        choices: [{ label: question.action, value: true, default: true }],
        close: 'Cancel',
      }).pipe(Effect.map((confirmed) => confirmed ?? false)),
    /** A message with one button per label, closed by "Dismiss": the
     *  label chosen, or `undefined` when closed. With no labels it is a
     *  plain notice with the platform's own OK. */
    ask: (
      level: NoticeLevel,
      message: string,
      labels: readonly string[],
      project?: string,
    ): Effect.Effect<string | undefined, HostFailed> =>
      choose(window, {
        type: level,
        message,
        project,
        choices: labels.map((label) => ({ label, value: label })),
        ...(labels.length > 0 && { close: 'Dismiss' }),
      }),
    /** The export's format dialog; a cancelled dialog answers `undefined`. */
    pickTranscriptExportFormat: (project: string) =>
      choose(window, {
        type: 'question',
        message: TRANSCRIPT_EXPORT_COPY.pick.title,
        detail: TRANSCRIPT_EXPORT_COPY.pick.prompt,
        project,
        choices: TRANSCRIPT_EXPORT_COPY.formats.map(
          ({ label, format }, index) => ({
            label,
            value: format,
            ...(index === 0 && { default: true as const }),
          }),
        ),
        close: 'Cancel',
      }),
  };
}
