import type { QueuedFollowUp } from '@shared/session/runRows';
import { escapeText } from '@shared/utils/xmlEscape';
import { formatLocalTime } from '@utils/text/stringUtils';

/** A wake note: what a run wrote to itself for a later time (the `wake`
 *  tool), as its queued row holds it. Times are epoch milliseconds. */
export interface WakeNote {
  /** The row's `followUpId`: what a cancel names. */
  readonly id: string;
  readonly note: string;
  /** When the run asked for it: the row's commit time. */
  readonly asked: number;
  readonly due: number;
}

/** The wake note `row` is, if it is one: a message the run sent itself
 *  (`from.kind: 'self'`), the one kind of row that holds a time. */
export const wakeNoteOf = ({
  followUpId,
  at,
  content,
}: QueuedFollowUp): WakeNote | undefined =>
  'text' in content && content.from.kind === 'self'
    ? { id: followUpId, note: content.text, asked: at, due: content.from.due }
    : undefined;

/** The wake notes among a run's pending input, in the order it asked. */
export const wakeNotes = (rows: readonly QueuedFollowUp[]): WakeNote[] =>
  rows.flatMap((row) => wakeNoteOf(row) ?? []);

/**
 * A wake note as its run's model reads it, rendered where the row becomes
 * the run's message: it says the run wrote the note itself, when it asked,
 * when the note was due and when it is delivered (`now`), which is later
 * than due when no process held the run then. Without the frame the model
 * would read the note as a person's message.
 */
export const wakeNoteText = (
  { note, asked, due }: Omit<WakeNote, 'id'>,
  now: number,
): string =>
  [
    `<wake-note asked="${formatLocalTime(asked)}" due="${formatLocalTime(due)}" delivered="${formatLocalTime(now)}">`,
    'You wrote this note to yourself when you arranged to be continued at the due time. No person sent it: read it as your own reminder and decide what to do now.',
    '',
    escapeText(note),
    '</wake-note>',
  ].join('\n');
