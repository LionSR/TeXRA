/**
 * What a person's or another run's message reads as to the agent it is sent
 * to, the harness's own loop and an external agent alike.
 */
import { Effect } from 'effect';

import { wakeNoteOf, wakeNoteText } from '@agent/followUp/followUpMessages';
import { LaunchRefused } from '@common/errors/agentErrors';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type { AgentConfig } from '@shared/schemas';
import type { QueuedFollowUp } from '@shared/session/runRows';
import { withMessageSource } from '@shared/transcript/conversationFormat';
import { skillActivationText } from '@skills/runtimeSkills';
import { formatDelivery } from './deliveryEnvelope';

/**
 * The task a run opens on: its instruction, led by the activation block of
 * each skill its user picked. A skill that is not enabled refuses the
 * launch.
 */
export const openingRequest = Effect.fn('openingRequest')(function* (
  { instruction, skills }: Pick<AgentConfig, 'instruction' | 'skills'>,
  roots: WorkspaceRoots,
) {
  const task = instruction.trim();
  if (skills.length === 0) return task;
  return yield* skillActivationText(roots, skills, task).pipe(
    Effect.catchTag('Rejected', ({ reason }) =>
      Effect.fail(new LaunchRefused({ message: reason })),
    ),
  );
});

/**
 * A queued message's text at `now`: a child's delivery as its envelope, a
 * person's with where it came from, and a note the run wrote to itself
 * framed as its own.
 */
export const followUpText = (row: QueuedFollowUp, now: number): string => {
  const { content } = row;
  if ('delivery' in content) return formatDelivery(content.delivery);
  if (content.from.kind === 'user')
    return withMessageSource(content.text, content.from.source);
  const note = wakeNoteOf(row);
  return note === undefined ? content.text : wakeNoteText(note, now);
};
