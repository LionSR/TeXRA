/**
 * A session's description: when a run starts, or resumes without one, a short
 * AI summary of what it aims to accomplish, its `run.description` row.
 */

import { Context, Effect, Exit, Fiber, Option } from 'effect';

import { helperCall } from '@agent/runtime/helperModel';
import { classifyAgentError } from '@common/errors/failureVerdict';
import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/workspaceRoots';
import type { AppState } from '@shared/config/settings';
import type { Secrets } from '@platform/secrets';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import {
  RUN_OUTCOME,
  runEndErrorMessage,
  type RunId,
  type RunOutcome,
  type AgentConfig,
} from '@shared/schemas';
import { SessionLog } from '@shared/session/runHistory';
import { escapeText } from '@shared/utils/xmlEscape';
import { withoutOuterQuotes } from '@utils/text/stringUtils';
import type { UsageLog } from '@shared/usageLog';
import { descriptionRow } from '@shared/session/runFacts';
import { usageAgentName } from './run/pricing';
import type { PlanQuotas } from '@model/planQuotas';
import type { HttpClient } from 'effect/http';

const CHANNEL = 'SessionDescription';
const MAX_DESCRIPTION_WORDS = 12;
const TRAILING_PUNCTUATION = /[.!?…]+$/;

/**
 * Normalize a model-generated session description. Empty when the result has no
 * meaningful content.
 */
function cleanSessionDescription(text: string): string {
  const line = text
    .trim()
    .replaceAll(/\s*\n\s*/g, ' ')
    .replace(TRAILING_PUNCTUATION, '');
  const cleaned = withoutOuterQuotes(line)
    .replace(TRAILING_PUNCTUATION, '')
    .trim();
  if (!cleaned) return '';
  if (cleaned.split(/\s+/).length > MAX_DESCRIPTION_WORDS) return '';
  return cleaned;
}

const SYSTEM_PROMPT = `Write a specific session label from the run's name and the user's instruction. Start with an -ing verb, as in "Reviewing the introduction" or "Refactoring retry logic". Use at most 10 words. Return only the phrase without quotes or a final period.`;

/**
 * The instruction text shown to the user for a run: the display override when
 * it carries content, otherwise the real instruction.
 */
export function getDisplayedInstruction(
  config: Pick<AgentConfig, 'displayInstruction' | 'instruction'>,
): string {
  return config.displayInstruction?.trim() || config.instruction.trim();
}

/**
 * Whether the session labels its root runs: one extra helper-model request per
 * root run, off unless the process layer provides it (`processLayer` does;
 * `Sessions.layer` does not).
 */
export const LabelsRootRuns = Context.Reference<boolean>(
  '@texra-ai/worldline/agent/LabelsRootRuns',
  { defaultValue: () => false },
);

/** How long a run's end may wait on its optional description. */
const DESCRIPTION_DEADLINE = '20 seconds';

/**
 * Generate and commit a root run's description, while it has no title: no run
 * is described twice. Never fails: an unavailable or failing helper is warned
 * about and the run keeps its agent-name label. The row carries the request's
 * priced usage, which the run's spend counts; an answer that makes no label has
 * no row, and the warning says so.
 */
const generateSessionDescription = Effect.fn('generateSessionDescription')(
  function* (
    runId: RunId,
    config: AgentConfig,
  ): Effect.fn.Return<
    void,
    never,
    | HttpClient.HttpClient
    | UsageLog
    | AppState
    | Secrets
    | SubscriptionAccounts
    | PlanQuotas
    | SessionLog
    | SessionRoots
  > {
    const instruction = getDisplayedInstruction(config);
    if (!instruction) return;
    const log = yield* SessionLog;
    const { config: settings } = yield* SessionRoots;
    yield* Effect.gen(function* () {
      const facts = yield* log.facts(runId);
      if (facts === null || facts.title !== null) return;
      const answered = yield* helperCall(
        settings,
        {
          userPrompt: `<agent>${escapeText(config.label)}</agent>\n<instruction>${escapeText(instruction)}</instruction>`,
          systemPrompt: SYSTEM_PROMPT,
        },
        {
          agentName: usageAgentName(config),
          runId,
        },
        // The run's end joins this fiber, and a label is not worth holding it
        // up.
        { retries: 0, runModel: config.model },
      ).pipe(Effect.timeoutOption(DESCRIPTION_DEADLINE));
      if (Option.isNone(answered))
        return yield* warnFailure(
          `The helper model did not answer within ${DESCRIPTION_DEADLINE}.`,
        );
      const { text, usage } = answered.value;
      const description = cleanSessionDescription(text);
      if (!description)
        return yield* Effect.logWarning(
          `The helper's answer for ${runId} makes no session label; its request's spend is not in the run's usage.`,
        ).pipe(withLogChannel(CHANNEL));
      yield* log.transact([
        {
          ...descriptionRow(runId, description, 'model'),
          ...(usage === null ? {} : { usage }),
        },
      ]);
      yield* Effect.logInfo(`Generated session description for ${runId}`).pipe(
        withLogChannel(CHANNEL),
      );
    }).pipe(Effect.catch(warnFailure), Effect.catchDefect(warnFailure));
  },
);

/**
 * `flow` with the run's description made concurrently: joined once the flow has
 * ended, so its row lands before `run.end`, and interrupted by a stop. A
 * description committed after `run.end` could recreate a run another host
 * deleted.
 */
export const withSessionDescription =
  (runId: RunId, config: AgentConfig) =>
  <A extends { readonly outcome: RunOutcome }, E, R>(
    flow: Effect.Effect<A, E, R>,
  ) =>
    Effect.acquireUseRelease(
      Effect.forkChild(generateSessionDescription(runId, config)),
      (description) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(flow);
          // Joined here, not in the release, which a stop could not cut.
          if (
            Exit.isFailure(exit) ||
            exit.value.outcome !== RUN_OUTCOME.CANCELLED
          )
            yield* Fiber.join(description);
          return yield* exit;
        }),
      Fiber.interrupt,
    );

function warnFailure(cause: unknown): Effect.Effect<void> {
  return Effect.logWarning(
    `Failed to generate session description: ${runEndErrorMessage(classifyAgentError(cause))}`,
  ).pipe(withLogChannel(CHANNEL));
}
