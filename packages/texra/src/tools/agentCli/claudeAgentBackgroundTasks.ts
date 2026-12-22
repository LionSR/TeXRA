/**
 * Project Claude Code's process-local background-task level signal onto one
 * ordinary TeXRA tool card inside the owning `claude_code` stream.
 *
 * These are not TeXRA child executions: the SDK supplies no TeXRA stream or
 * execution identity. The SDK also specifies that this level must not be
 * paired with task edge messages, whose ordering is independent. Replacing
 * the card from each full snapshot therefore keeps the adapter small and
 * preserves TeXRA's execution registry as the sole child-stream owner.
 */

// Third-party imports
import { Effect, Ref } from 'effect';

// Local imports
import type { AgentTrace, ToolCardHandle } from '@texra-ai/worldline/plugins';
import {
  formatResultCount,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';

// Third-party type imports
import type { SDKBackgroundTasksChangedMessage } from '@anthropic-ai/claude-agent-sdk';

type BackgroundTasks = SDKBackgroundTasksChangedMessage['tasks'];
const CLAUDE_BACKGROUND_TASK_TOOL_NAME = 'claude:background_tasks';

function buildBackgroundTaskLog(tasks: BackgroundTasks): ToolUseLog {
  return {
    toolName: CLAUDE_BACKGROUND_TASK_TOOL_NAME,
    summary: formatResultCount(tasks.length, 'Claude background task'),
    input: { source: 'background_tasks_changed' },
    output: { tasks },
    status: 'in_progress',
  };
}

/** The card of one query's background tasks, replaced with each full set it
 *  is given. The caller's scope ends with the query, and closes the card. */
export const claudeBackgroundTasks = Effect.fnUntraced(function* (
  logger: AgentTrace,
) {
  const active = yield* Ref.make<ToolCardHandle | undefined>(undefined);
  const complete = (summary: string, log?: ToolUseLog) =>
    Effect.flatMap(
      Ref.getAndSet(active, undefined),
      (card) =>
        card?.update((shown) => ({
          ...(log ?? shown),
          summary,
          status: 'completed',
        })) ?? Effect.void,
    );
  yield* Effect.addFinalizer(() => complete('Claude session ended'));
  return Effect.fnUntraced(function* (tasks: BackgroundTasks) {
    const log = buildBackgroundTaskLog(tasks);
    if (tasks.length === 0)
      return yield* complete('No Claude background tasks remain', log);
    const card = yield* Ref.get(active);
    if (card) yield* card.update(() => log);
    else yield* Ref.set(active, yield* logger.openToolCard(log));
  }, Effect.uninterruptible);
});
