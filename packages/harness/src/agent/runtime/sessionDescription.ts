/**
 * Session description generation.
 *
 * When a run starts, or resumes without one, generates a short AI summary
 * describing what it aims to accomplish, published as the run's
 * `run.description` row so the stream tab, history view, and future agents
 * can quickly understand each session.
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
import type { UsageLog } from '@shared/usageLog';
import { descriptionRow } from '@shared/session/runFacts';
import { usageAgentName } from './run/pricing';
import type { PlanQuotas } from '@model/planQuotas';
import type { HttpClient } from 'effect/http';

const CHANNEL = 'SessionDescription';
const MAX_DESCRIPTION_WORDS = 12;
const TRAILING_PUNCTUATION = /[.!?…]+$/;

/**
 * Normalize a model-generated session description: collapse newlines,
 * strip surrounding quotes/backticks, and drop trailing sentence
 * punctuation (its row cuts the length, `descriptionRow`). Returns an empty
 * string when the cleaned result has no meaningful content.
 */
function cleanSessionDescription(text: string): string {
  const cleaned = text
    .trim()
    .replaceAll(/\s*\n\s*/g, ' ')
    .replace(TRAILING_PUNCTUATION, '')
    // One pair of quotes around the whole label, not the quote that closes
    // a term at its end: "Renaming the key to `apiKey`" keeps both.
    .replace(/^(["'`])((?:(?!\1).)*)\1$/, '$2')
    .replace(TRAILING_PUNCTUATION, '')
    .trim();
  if (!cleaned) return '';
  if (cleaned.split(/\s+/).length > MAX_DESCRIPTION_WORDS) return '';
  return cleaned;
}

const SYSTEM_PROMPT = `Write a specific session label from the run's name and the user's instruction. Start with an -ing verb, as in "Reviewing the introduction" or "Refactoring retry logic". Use at most 10 words. Return only the phrase without quotes or a final period.`;

/**
 * The instruction text shown to the user for a run: the display override when
 * it carries content, otherwise the real instruction. Single owner of that
 * derivation for both the stream-tab user message and the session description,
 * so a blank display override can never surface as a blank label on one
 * surface and the instruction on the other.
 */
export function getDisplayedInstruction(
  config: Pick<AgentConfig, 'displayInstruction' | 'instruction'>,
): string {
  return config.displayInstruction?.trim() || config.instruction.trim();
}

/**
 * Whether the session labels its root runs: one extra helper-model request
 * per root run, counted in the run's usage through its `run.description`.
 * The label is the app's (a session's title in its run list and history),
 * so it is off unless the process layer provides it (`processLayer`
 * does; `Sessions.layer` does not); a child
 * run is never labelled and keeps the label its call gave it.
 */
export const LabelsRootRuns = Context.Reference<boolean>(
  '@texra-ai/worldline/agent/LabelsRootRuns',
  { defaultValue: () => false },
);

/** How long a run's end may wait on its optional description. */
const DESCRIPTION_DEADLINE = '20 seconds';

/**
 * Generate and persist a session description from the user's instruction.
 *
 * Started concurrently at the beginning of a run and joined before run
 * ownership is released. Never fails: an unavailable or failing helper is
 * warned about and the run keeps its agent-name label. Stopping the run
 * interrupts it.
 *
 * Only a root run of a session that labels its runs ({@link LabelsRootRuns})
 * qualifies, and only while it has no title: a launcher's own, or the
 * one an earlier activation's helper wrote, so no run is described twice.
 * Uses the configured helper model, else the run's own, for a one-shot,
 * non-streaming call.
 * On success, commits the run's `run.description` row, which the session view
 * and every renderer read, with the request's priced usage, which the run's
 * spend counts. An answer that makes no label has no row to carry its
 * spend, and the warning says so.
 *
 * The helper model is resolved against the session's settings
 * (`SessionRoots`) and the process `Secrets` and subscription accounts read
 * from context.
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
      // A run already described, or one gone, keeps what it has.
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
        // No automatic retry and a short deadline: the run's end joins this
        // fiber, and a label is not worth holding it up.
        { retries: 0, runModel: config.model },
      ).pipe(Effect.timeoutOption(DESCRIPTION_DEADLINE));
      if (Option.isNone(answered))
        return yield* warnFailure(
          `The helper model did not answer within ${DESCRIPTION_DEADLINE}.`,
        );
      const { text, usage } = answered.value;
      const description = cleanSessionDescription(text);
      // No row to carry the request's spend: say where it went.
      if (!description)
        return yield* Effect.logWarning(
          `The helper's answer for ${runId} makes no session label; its request's spend is not in the run's usage.`,
        ).pipe(withLogChannel(CHANNEL));

      // A refused commit fails this helper alone: the catch below warns.
      yield* log.transact([
        {
          ...descriptionRow(runId, description, 'model'),
          ...(usage === null ? {} : { usage }),
        },
      ]);
      yield* Effect.logInfo(`Generated session description for ${runId}`).pipe(
        withLogChannel(CHANNEL),
      );
    }).pipe(
      Effect.catch((error) => warnFailure(error)),
      Effect.catchDefect((defect) => warnFailure(defect)),
    );
  },
);

/**
 * `flow` with the run's description made concurrently, which finishes
 * before the lifecycle writes `run.end`: joined once the flow has ended, so
 * its row lands first, and interrupted by a stop, whose label is not worth
 * waiting for. A description committed after `run.end` reads as a fact of a
 * run that has already ended, and could recreate a run another host deleted.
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
