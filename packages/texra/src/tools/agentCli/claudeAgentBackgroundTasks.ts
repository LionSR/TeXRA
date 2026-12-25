/**
 * Project Claude Code's process-local background-task level signal onto one
 * ordinary TeXRA tool card inside the owning `claude_code` stream.
 *
 * These are not TeXRA child executions: the SDK supplies no TeXRA stream or
 * execution identity. The SDK also specifies that this level must not be
 * paired with task edge messages, whose ordering is independent. Replacing
 * the card from each full snapshot therefore keeps the adapter small and
 * preserves TeXRA's execution registry as the sole child-stream owner. A
 * workflow's progress only adds words to a task the level lists: it never
 * adds or removes one.
 */

// Third-party imports
import { Effect, Option, Ref, Schema } from 'effect';

// Local imports
import type { AgentTrace, ToolCardHandle } from '@texra-ai/worldline/plugins';
import {
  formatResultCount,
  joinFacts,
  type ToolUseLog,
} from '@texra-ai/worldline/schemas';

// Third-party type imports
import type {
  SDKBackgroundTasksChangedMessage,
  SDKTaskProgressMessage,
} from '@anthropic-ai/claude-agent-sdk';

type BackgroundTasks = SDKBackgroundTasksChangedMessage['tasks'];
const CLAUDE_BACKGROUND_TASK_TOOL_NAME = 'claude:background_tasks';

/** The agents a workflow task has listed so far, all of them each time.
 *  Claude Code sends this field but the SDK's types leave it out, so a frame
 *  or an entry that reads otherwise is passed over. */
const readWorkflow = Schema.decodeUnknownOption(
  Schema.Struct({ workflow_progress: Schema.Array(Schema.Unknown) }),
);
const readWorkflowAgent = Schema.decodeUnknownOption(
  Schema.Struct({
    type: Schema.Literal('workflow_agent'),
    index: Schema.Int,
    state: Schema.String,
    phaseTitle: Schema.optional(Schema.String),
  }),
);

/** How far a workflow is, in one line: `Verify · 3 of 7 agents done`.
 *  Undefined for a task that is no workflow or has listed no agent yet. */
function workflowLine(message: SDKTaskProgressMessage): string | undefined {
  const entries = Option.getOrUndefined(readWorkflow(message));
  const listed =
    entries?.workflow_progress.flatMap((entry) =>
      Option.toArray(readWorkflowAgent(entry)),
    ) ?? [];
  const agents = [...new Map(listed.map((a) => [a.index, a])).values()];
  if (agents.length === 0) return undefined;
  const count = (state: string) =>
    agents.filter((agent) => agent.state === state).length;
  const failed = count('error');
  return joinFacts([
    agents.findLast(({ state }) => state === 'progress')?.phaseTitle,
    `${count('done')} of ${formatResultCount(agents.length, 'agent')} done`,
    failed > 0 && `${failed} failed`,
  ]);
}

/** The card of one query's background tasks: `show` replaces it with each
 *  full set, and `progress` adds how far a listed workflow is. The caller's
 *  scope ends with the query, and closes the card. */
export const claudeBackgroundTasks = Effect.fnUntraced(function* (
  logger: AgentTrace,
) {
  const active = yield* Ref.make<ToolCardHandle | undefined>(undefined);
  let live: BackgroundTasks = [];
  const lines = new Map<string, string>();
  const liveLog = (): ToolUseLog => ({
    toolName: CLAUDE_BACKGROUND_TASK_TOOL_NAME,
    summary: joinFacts([
      formatResultCount(live.length, 'Claude background task'),
      ...live.map(({ task_id }) => lines.get(task_id)),
    ]),
    input: { source: 'background_tasks_changed' },
    output: {
      tasks: live.map((task) => {
        const progress = lines.get(task.task_id);
        return progress === undefined ? task : { ...task, progress };
      }),
    },
    status: 'in_progress',
  });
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
  return {
    show: Effect.fnUntraced(function* (tasks: BackgroundTasks) {
      live = tasks;
      const log = liveLog();
      if (tasks.length === 0)
        return yield* complete('No Claude background tasks remain', log);
      const card = yield* Ref.get(active);
      if (card) yield* card.update(() => log);
      else yield* Ref.set(active, yield* logger.openToolCard(log));
    }, Effect.uninterruptible),
    // A frame comes with every tool call; the card is written again only
    // when its line changes.
    progress: Effect.fnUntraced(function* (message: SDKTaskProgressMessage) {
      const line = workflowLine(message);
      if (line === undefined || lines.get(message.task_id) === line) return;
      lines.set(message.task_id, line);
      if (!live.some(({ task_id }) => task_id === message.task_id)) return;
      const card = yield* Ref.get(active);
      yield* card?.update(liveLog) ?? Effect.void;
    }, Effect.uninterruptible),
  };
});
