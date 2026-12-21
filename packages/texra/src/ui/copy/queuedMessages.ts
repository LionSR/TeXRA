import {
  earliestNoteDue,
  formatResultCount,
  joinFacts,
  pluralize,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { formatShortDateTime } from '@ui/formatting/dateTimeFormat';

/** The heading over the messages waiting for the run to take them, in every
 *  host: `Queued messages (2)`. */
export function queuedMessagesTitle(count: number): string {
  return `${pluralize(count, 'Queued message', 'Queued messages')} (${count})`;
}

/** What the control beside a note the run wrote itself for a later time
 *  says it does: the note is dropped unread, so the run does not continue
 *  for it. */
export const CANCEL_NOTE_LABEL = 'Cancel this wake-up';

/** How many messages wait for the run, in every host: `2 queued messages`,
 *  or `queued 2` where a status bar has a chip's room. */
export function queuedMessagesCount(
  count: number,
  style: 'long' | 'narrow' = 'long',
): string {
  return style === 'narrow'
    ? `queued ${count}`
    : formatResultCount(count, 'queued message');
}

/**
 * What waits on a run, as its tab or a status bar says it: the messages it
 * has yet to read, then the earliest note it wrote itself for a later time
 * (`note due Nov 14, 2026, 09:12 AM`), which is when it continues with
 * nobody asking. Empty when nothing waits. The time is stated, never
 * counted down, so the line stays true of a note that came due while no
 * process held the run.
 */
/** When a run continues with nobody asking, as a list says it beside the
 *  run; undefined when it holds no note for a later time. */
export const noteDueLabel = (due: number | undefined): string | undefined =>
  due === undefined ? undefined : `note due ${formatShortDateTime(due)}`;

export function queuedInputLabel(
  followUps: RunView['queuedFollowUps'],
  style: 'long' | 'narrow' = 'long',
): string {
  const messages = followUps.filter(({ due }) => due === undefined).length;
  return joinFacts([
    messages > 0 ? queuedMessagesCount(messages, style) : undefined,
    noteDueLabel(earliestNoteDue({ queuedFollowUps: followUps })),
  ]);
}
