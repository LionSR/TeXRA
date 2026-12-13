import { formatResultCount, pluralize } from '@texra-ai/worldline/schemas';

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
