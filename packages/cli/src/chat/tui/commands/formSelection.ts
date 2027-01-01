// How a built-in slash form runs its selection: on the chat's runner, since a
// form may close before its action ends, with a failure said in the transcript.

import { Cause, Effect } from 'effect';

import { toErrorMessage } from '@texra-ai/worldline/schemas';

import { formProgress, type FormProgress } from '../state/cliState';
import {
  appendLocalErrorTranscript,
  appendLocalNotice,
} from '../state/transcript';
import type {
  SlashCommandContext,
  SlashCommandEffect,
  SlashCommandOutput,
} from './handlers/slashContext';
import type { SlashFormProps } from './slashRegistry';

/** A slash form's failure, said in the transcript. */
export const reportFormError = (error: unknown): void =>
  appendLocalErrorTranscript(toErrorMessage(error));

/** Run `action` on a selection, closing the form before it or after it. */
export function bindSelection<T>(
  { chat }: SlashCommandContext,
  { onDone, onPersist, echoOnPersist }: SlashFormProps,
  closes: 'before' | 'after',
  action: (value: T) => SlashCommandEffect,
): (value: T) => void {
  return (value) => {
    if (echoOnPersist) onPersist();
    if (closes === 'before') onDone();
    chat.fork(
      Effect.suspend(() => action(value)).pipe(
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            onPersist();
            reportFormError(Cause.squash(cause));
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            if (closes === 'after') onDone();
          }),
        ),
      ),
    );
  };
}

/** Run `action` on a selection behind a busy frame, which Escape cancels and
 *  which stays up at the end while it holds a link or a code to copy. */
export function bindBusySelection<T>(
  { chat }: SlashCommandContext,
  onDone: () => void,
  busyTitle: (value: T) => string,
  action: (value: T, output: SlashCommandOutput) => SlashCommandEffect,
): (value: T) => void {
  return (value) => {
    // The token tells whether this submission is still live: a new chat or a
    // later submission holds another progress, or none.
    const token = Symbol('form submission');
    const live = (): FormProgress | undefined => {
      const current = formProgress.get();
      return current?.token === token ? current : undefined;
    };
    const update = (change: Partial<FormProgress>): void => {
      const current = live();
      if (current) formProgress.set({ ...current, ...change });
    };
    const close = (): void => {
      if (!live()) return;
      formProgress.set(undefined);
      onDone();
    };
    const finish = (change: Partial<FormProgress>): void =>
      live()?.copyable ? update(change) : close();

    formProgress.set({
      token,
      status: 'running',
      title: busyTitle(value),
      archiveCopyable: () => {
        const copyable = live()?.copyable;
        if (!copyable || copyable.archived) return;
        appendLocalNotice(copyable.text);
        update({
          message: 'Authentication instructions were written to scrollback.',
          copyable: { ...copyable, archived: true },
        });
      },
      cancel: () => {
        if (!live()) return;
        running.interruptUnsafe();
        close();
      },
    });
    const output: SlashCommandOutput = {
      appendOutcome: (message) => {
        if (!live()) return;
        appendLocalNotice(message);
        update({ message });
      },
      writeProgress: (message, options) => {
        // Guidance must outlive the next status line, which replaces it here.
        if (options?.persistent && live()) appendLocalNotice(message);
        update({
          message,
          ...(options?.copy !== undefined && {
            copyable: { text: message, copies: options.copy, archived: false },
          }),
        });
      },
    };
    const running = chat.fork(
      Effect.suspend(() => action(value, output)).pipe(
        Effect.matchCause({
          onSuccess: () => finish({ status: 'succeeded' }),
          onFailure: (cause) => {
            const current = live();
            if (!current) return;
            const error = Cause.squash(cause);
            const message = toErrorMessage(error);
            const copyable = current.copyable?.text;
            reportFormError(
              copyable ? new Error(`${message}\n${copyable}`) : error,
            );
            finish({ status: 'failed', message });
          },
        }),
      ),
    );
  };
}
