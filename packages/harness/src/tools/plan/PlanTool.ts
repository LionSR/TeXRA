/**
 * The plan tool: propose or replace the plan, a plain objective document
 * stating what to achieve, the approach, and a verifiable stopping
 * condition. Every proposal gates on the user's approval. A plan proposed
 * with a `goal` runs, once approved, as the configured goal strategy
 * (`goalScript`): a background script of this conversation with the plan as
 * its objective.
 */

// Third-party imports
import { hasOpenWork, runViewOf } from '@shared/session/sessionView';
import { Effect, Schema } from 'effect';

// Local imports
import { requestApproval } from '@agent/runtime/requests';
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { goalGrant } from '@agent/runtime/runGrants';
import { withLogChannel } from '@logger/effectLog';
import { NO_APPROVAL_GRANTS } from '@shared/approvalBypassKind';
import { Settings } from '@shared/config/settings';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import {
  GOAL_PLAN_KIND,
  GoalBudgetUsdSchema,
  PlanSchema,
  RunIdSchema,
  runsScript,
  ToolError,
  type Plan,
  type ToolFact,
  type ToolResult,
} from '@shared/schemas';
import { declineResult } from '@tools/approval/declineCopy';
import { backgroundScript } from '@tools/codemode/backgroundScript';
import { defineTool } from '@tools/core/definition';
import { MAX_TIMEOUT_MS, optionalInput } from '@tools/core/inputSchema';
import { executed, ToolOutputSchema } from '@tools/core/result';

// Local file imports
import { goalScript } from './goalScript';
import {
  GOAL_MAX_COST_SETTING,
  GOAL_STRATEGY_SETTING,
} from '@shared/state/stateSettings';

const CHANNEL = 'PlanTool';

/** A goal's background script, by its title. */
const GOAL_TITLE = 'Goal';

const PLAN = 'plan';

class GoalRunning extends Schema.TaggedError<GoalRunning>()('GoalRunning', {
  runId: RunIdSchema,
}) {}

/** The run an approved goal launched, on its result. */
const LaunchedSchema = Schema.Struct({ runId: RunIdSchema });

const PlanToolInputSchema = Schema.Struct({
  ...PlanSchema.fields,
  goal: optionalInput(
    Schema.Struct({
      maxCostUsd: optionalInput(
        Schema.Union([
          GoalBudgetUsdSchema.check(Schema.isGreaterThan(0)),
          Schema.Literal('unlimited'),
        ]),
        'Specify a positive USD amount only if the user requested it, or "unlimited" only if they explicitly requested no spending limit. Otherwise leave null for the user default. Spending is checked between rounds and can exceed the budget.',
      ),
    }),
    'Run the plan as a goal: rounds in the background until a separate judge confirms the stopping condition. Leave null to work on the plan yourself in this conversation.',
  ),
});

type PlanToolInput = typeof PlanToolInputSchema.Type;

/** `plan` as the run's approved plan: the approving result's fact. */
const approvedPlan = (plan: Plan): ToolFact => ({
  plugin: GOAL_PLAN_KIND.plugin,
  kind: GOAL_PLAN_KIND.kind,
  version: GOAL_PLAN_KIND.version,
  value: plan,
});

/**
 * Run the just-approved plan as a goal: a background script of this
 * conversation that runs the strategy `goal.strategy` names, whose rounds
 * are this agent again (`self()`), with the plan document verbatim as its
 * objective. Its rounds run shell commands without asking and otherwise
 * follow the conversation's approvals.
 */
const runPlanAsGoal = Effect.fn('PlanTool.runPlanAsGoal')(function* (
  call: RunToolCall,
  plan: Plan,
  maxCostUsd: number,
) {
  const strategy = yield* Settings.get(call.env.roots, GOAL_STRATEGY_SETTING);
  const script = yield* backgroundScript(
    call,
    {
      code: goalScript(strategy, plan.objective, maxCostUsd),
      // A goal's script may run as long as any script may.
      timeoutMs: MAX_TIMEOUT_MS,
    },
    GOAL_TITLE,
    goalGrant(['bash'])(NO_APPROVAL_GRANTS),
  );
  const parent = call.run.runId;
  const runs = yield* RunRegistry;
  // The caller can be interrupted while its child keeps opening. Hold
  // the permit on the child until its start is visible to the next plan.
  const launch = Effect.gen(function* () {
    // A child's parent card identifies the plan even when a provider
    // reused a call id or the conversation resumed while the child opened.
    const log = yield* SessionLog;
    const views = yield* SessionViewAccess;
    const view = yield* views.latest;
    // A goal that ended still holds the conversation while work it started
    // (a round's background agent) runs on.
    for (const id of runViewOf(view, parent)?.childIds ?? []) {
      const child = runViewOf(view, id);
      if (
        child?.identity.kind !== 'script' ||
        !hasOpenWork(child) ||
        child.launch?.card == null
      )
        continue;
      const start = views.record(id)?.start;
      if (start && (yield* log.launchingCall(start))?.toolName === PLAN)
        return yield* new GoalRunning({ runId: id });
    }
    return yield* script.launch;
  }).pipe(runs.withChildOpening(parent));
  const existing = yield* runs.start(script.runId, launch, parent).pipe(
    Effect.asVoid,
    Effect.catchTag('GoalRunning', ({ runId }) => Effect.succeed(runId)),
  );
  if (existing !== undefined)
    return executed(
      `The plan is approved, but a goal is already running (run ${existing}): it was not started again. Work on the plan in this conversation, or stop that goal first and propose the plan again.`,
      'Plan approved: a goal is already running',
    );
  return {
    ...script.receipt,
    output:
      `The plan is approved and runs as a goal: a background ` +
      `script runs you again in rounds until a round says the stopping ` +
      `condition holds and a separate judge's checks confirm it, or the goal ` +
      `pauses.\n\n` +
      `${script.receipt.output ?? ''}\n\n` +
      `Leave the objective to the goal's rounds: end this turn, and report ` +
      `the goal's result to the user when it arrives, with each of its ` +
      `claims that is not verified.`,
    summary: 'Plan approved: running as a goal',
  } satisfies ToolResult;
});

/**
 * Request user approval for a new plan. Pauses run until approved/rejected.
 */
const proposePlan = Effect.fn('PlanTool.proposePlan')(function* (
  call: RunToolCall,
  input: PlanToolInput,
) {
  // A goal forks a conversation and reports to its later turns: a run no
  // later turn reaches has none, and a script's run is no conversation to
  // fork.
  if (
    input.goal != null &&
    (!call.canReceiveReplies || runsScript(call.run.config))
  )
    return yield* new ToolError(
      'A goal runs from a conversation, forks it and reports to its later turns; this run is not one. Propose the plan without `goal` and work on it in this run.',
    );
  const plan = { objective: input.objective };
  call.run.onProgress?.(`plan: ${plan.objective}`);
  // Resolve the default before asking. A later settings change must not
  // change the amount the user saw when approving this goal.
  const goal =
    input.goal == null
      ? undefined
      : {
          maxCostUsd:
            input.goal.maxCostUsd === 'unlimited'
              ? 0
              : (input.goal.maxCostUsd ??
                (yield* Settings.get(call.env.roots, GOAL_MAX_COST_SETTING))),
        };
  yield* Effect.logInfo('Requesting approval for plan objective');

  const result = yield* requestApproval(call, {
    kind: 'planApproval',
    data: { plan, goal },
  });

  if (result.action === 'approve') {
    yield* Effect.logInfo('Plan approved');
    const approved = goal
      ? yield* runPlanAsGoal(call, plan, goal.maxCostUsd)
      : executed(
          'Plan approved. Work toward the objective.',
          'Plan approved: proceed with implementation',
        );
    // Approved whether or not the goal started; only a launch that failed
    // (an error result, which carries no facts) leaves it unrecorded.
    return approved.status === 'executed'
      ? { ...approved, facts: [approvedPlan(plan)] }
      : approved;
  }

  yield* Effect.logInfo(`Plan approval: ${result.action}`).pipe(
    Effect.annotateLogs({ data: result }),
  );
  return declineResult('Plan approval', result, {
    rejected: 'Plan rejected: revise your approach and propose an updated plan',
  });
}, withLogChannel(CHANNEL));

export const PlanTool = defineTool({
  name: PLAN,
  requiresApproval: 'inBody',
  description: `Propose or replace the current plan. Pass \`objective\` as a plain document stating what to achieve, the intended approach, and a verifiable stopping condition. Set \`goal\` when the objective is worth sustained work and its stopping condition can be checked: rounds of you then work on it in the background until a separate judge confirms the condition. When approval is required, the user approves or rejects the plan as proposed. Otherwise, it is approved at once and a goal starts. Propose a new plan only when the objective, the approach or how it runs changes.`,
  schema: PlanToolInputSchema,
  // A script whose plan starts a goal gets the goal's run back.
  returns: Schema.Union([LaunchedSchema, ToolOutputSchema]),
  execute: (input: PlanToolInput) =>
    inRunSession((call) => proposePlan(call, input)),
});
