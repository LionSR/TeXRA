import {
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
export function queuedInputLabel(
  followUps: RunView['queuedFollowUps'],
  style: 'long' | 'narrow' = 'long',
): string {
  const dues = followUps.flatMap(({ due }) => due ?? []);
  const messages = followUps.length - dues.length;
  const due = dues.length > 0 ? formatShortDateTime(Math.min(...dues)) : null;
  return joinFacts([
    messages > 0 ? queuedMessagesCount(messages, style) : undefined,
    due === null ? undefined : `note due ${due}`,
  ]);
}
