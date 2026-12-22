/** What every host says of the messages waiting for a run to read them. */
import {
  collapseWhitespace,
  earliestNoteDue,
  formatResultCount,
  joinFacts,
  pluralize,
  type QueuedMessage,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { messageSenderHeading } from '@ui/copy/messageSender';
import { formatShortDateTime } from '@ui/formatting/dateTimeFormat';

/** The heading over them: `Queued messages (2)`. */
export function queuedMessagesTitle(count: number): string {
  return `${pluralize(count, 'Queued message', 'Queued messages')} (${count})`;
}

/** The actions beside a queued message. Both take it out of the queue
 *  unread: Edit returns it to the input, and a cancelled note the run wrote
 *  itself for a later time no longer continues it. */
export const QUEUED_ACTION = {
  edit: 'Edit this message',
  cancel: 'Cancel this message',
  cancelNote: 'Cancel this wake-up',
} as const;

/** When the run reads the message, unless that is its next step, and the
 *  skills it brings: `read when this turn ends · with proof-check`. A time
 *  is stated, never counted down, so the line stays true of a note that came
 *  due while no process held the run. */
export function queuedMessageFacts({
  due,
  holdUntil,
  interrupted,
  skills,
}: QueuedMessage): string {
  let read: string | undefined;
  if (due !== undefined) read = `due ${formatShortDateTime(due)}`;
  else if (interrupted) read = 'waiting for you to continue';
  else if (holdUntil === 'turn') read = 'read when this turn ends';
  return joinFacts([read, skills && `with ${skills.join(', ')}`]);
}

/** The message as one line of a terminal: who sent it, when it is read and
 *  how it starts: `Note to self (due Nov 14, 2026, 09:12 AM): Check it`. */
export function queuedMessageLine(message: QueuedMessage): string {
  const { sender, text } = message;
  const who = sender && messageSenderHeading(sender, text);
  const facts = queuedMessageFacts(message);
  return [
    who && (facts ? who : `${who}:`),
    facts && (who ? `(${facts}):` : `(${facts})`),
    collapseWhitespace(text),
  ]
    .filter(Boolean)
    .join(' ');
}

/** When a run continues with nobody asking, as a list says it beside the
 *  run; undefined when it holds no note for a later time. */
export const noteDueLabel = (due: number | undefined): string | undefined =>
  due === undefined ? undefined : `note due ${formatShortDateTime(due)}`;

/**
 * What waits on a run, as its tab or a status bar says it: the messages it
 * has yet to read (`2 queued messages`, or `queued 2` where a status bar has
 * a chip's room), then the earliest note it wrote itself for a later time
 * (`note due Nov 14, 2026, 09:12 AM`), which is when it continues with
 * nobody asking. Empty when nothing waits. The time is stated, never
 * counted down, so the line stays true of a note that came due while no
 * process held the run.
 */
export function queuedInputLabel(
  run: Pick<RunView, 'queuedFollowUps'>,
  style: 'long' | 'narrow' = 'long',
): string {
  const count = run.queuedFollowUps.filter(
    ({ due }) => due === undefined,
  ).length;
  return joinFacts([
    count > 0 &&
      (style === 'narrow'
        ? `queued ${count}`
        : formatResultCount(count, 'queued message')),
    noteDueLabel(earliestNoteDue(run)),
  ]);
}
