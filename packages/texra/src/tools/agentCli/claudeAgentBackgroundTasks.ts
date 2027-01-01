/**
 * Claude Code's background tasks as one tool card inside the owning
 * `claude_code` stream. The SDK sends the full set at each change and says
 * not to pair it with its task start and end messages, whose order is
 * independent, so each snapshot replaces the card.
 */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import type { AgentTrace, ToolCardHandle } from '@texra-ai/worldline/plugins';
import {
  formatResultCount,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';

// Third-party type imports
import type { SDKBackgroundTasksChangedMessage } from '@anthropic-ai/claude-agent-sdk';

/** The card of one query's background tasks, replaced with each full set it
 *  is given. The caller's scope ends with the query, and closes the card. */
export const claudeBackgroundTasks = Effect.fnUntraced(function* (
  logger: AgentTrace,
) {
  let active: ToolCardHandle | undefined;
  const complete = (summary: string, log?: ToolUseLog) =>
    Effect.suspend(() => {
      const card = active;
      active = undefined;
      return (
        card?.update((shown) => ({
          ...(log ?? shown),
          summary,
          status: 'completed',
        })) ?? Effect.void
      );
    });
  yield* Effect.addFinalizer(() => complete('Claude session ended'));
  return Effect.fnUntraced(function* (
    tasks: SDKBackgroundTasksChangedMessage['tasks'],
  ) {
    const log: ToolUseLog = {
      toolName: 'claude:background_tasks',
      summary: formatResultCount(tasks.length, 'Claude background task'),
      input: { source: 'background_tasks_changed' },
      output: { tasks },
      status: 'in_progress',
    };
    if (tasks.length === 0)
      yield* complete('No Claude background tasks remain', log);
    else if (active) yield* active.update(() => log);
    else active = yield* logger.openToolCard(log);
  }, Effect.uninterruptible);
});
