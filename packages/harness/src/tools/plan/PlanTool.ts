/**
 * The plan tool: propose or replace the plan, a plain objective document
 * stating what to achieve, the approach, and a verifiable stopping
 * condition. Every proposal gates on the user's approval: approve, reject,
 * or run the plan as a goal, which runs the configured goal strategy
 * (`goalScript`) as a background script of this conversation with the plan
 * as its objective.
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
import {
  APPROVAL_BYPASS_KINDS,
  NO_APPROVAL_GRANTS,
  type ApprovalBypassKind,
} from '@shared/approvalBypassKind';
import { Settings } from '@shared/config/settings';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import {
  GOAL_PLAN_KIND,
  GoalBudgetUsdSchema,
  PlanSchema,
  RunIdSchema,
  runsScript,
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

/** The run a plan answered with a goal launched, on its result. */
const LaunchedSchema = Schema.Struct({ runId: RunIdSchema });

/** What a goal the user armed auto-approves: commands alone, or all agent
 *  work. */
const GOAL_AUTO_APPROVALS: Record<
  'commands' | 'allAgentWork',
  readonly ApprovalBypassKind[]
> = {
  commands: ['bash'],
  allAgentWork: [...APPROVAL_BYPASS_KINDS],
};

const PlanToolInputSchema = Schema.Struct({
  ...PlanSchema.fields,
  maxCostUsd: optionalInput(
    Schema.Union([
      GoalBudgetUsdSchema.check(Schema.isGreaterThan(0)),
      Schema.Literal('unlimited'),
    ]),
    'For this goal only. Specify a positive USD amount only if the user requested it, or "unlimited" only if they explicitly requested no spending limit. Otherwise leave null for the user default. Spending is checked between rounds and can exceed the budget.',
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
 * objective and the auto-approvals the user's answer chose on the script's
 * run, which its rounds inherit.
 * The conversation's own approvals stay as they were.
 */
const runPlanAsGoal = Effect.fn('PlanTool.runPlanAsGoal')(function* (
  call: RunToolCall,
  plan: Plan,
  maxCostUsd: number,
  armed: 'commands' | 'allAgentWork',
) {
  // A goal forks a conversation and reports to its later turns: a run no
  // later turn reaches has none, and a script's run is no conversation to
  // fork.
  if (!call.canReceiveReplies || runsScript(call.run.config))
    return executed(
      'A goal runs from a conversation, forks it and reports to its later turns; this run is not one: work on the approved plan in this run instead.',
      'Plan approved: no goal outside a conversation',
    );
  const strategy = yield* Settings.get(call.env.roots, GOAL_STRATEGY_SETTING);
  const script = yield* backgroundScript(
    call,
    {
      code: goalScript(strategy, plan.objective, maxCostUsd),
      // A goal's script may run as long as any script may.
      timeoutMs: MAX_TIMEOUT_MS,
    },
    GOAL_TITLE,
    goalGrant(GOAL_AUTO_APPROVALS[armed])(NO_APPROVAL_GRANTS),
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
      `The plan is approved, but a goal is already running (run ${existing}): it was not started again. Work on the plan in this conversation, or stop that goal first and run the plan as a goal again.`,
      'Plan approved: a goal is already running',
    );
  return {
    ...script.receipt,
    output:
      `The user approved this plan and runs it as a goal: a background ` +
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
  const plan = { objective: input.objective };
  call.run.onProgress?.(`plan: ${plan.objective}`);
  // Resolve the default before asking. A later settings change must not
  // change the amount the user saw when approving this goal.
  const maxCostUsd =
    input.maxCostUsd === 'unlimited'
      ? 0
      : (input.maxCostUsd ??
        (yield* Settings.get(call.env.roots, GOAL_MAX_COST_SETTING)));
  yield* Effect.logInfo('Requesting approval for plan objective');

  const result = yield* requestApproval(call, {
    kind: 'planApproval',
    // The tool is offered only while the goal plugin is on, so the user can
    // always run an approved plan as a goal.
    data: { plan, maxCostUsd },
  });

  if (result.action === 'approve') {
    yield* Effect.logInfo('Plan approved by user');
    return {
      ...executed(
        'Plan approved by the user. Work toward the objective.',
        'Plan approved: proceed with implementation',
      ),
      facts: [approvedPlan(plan)],
    };
  }

  if (result.action === 'approve_and_goal') {
    yield* Effect.logInfo('Plan approved by user with goal mode');
    const goal = yield* runPlanAsGoal(
      call,
      plan,
      maxCostUsd,
      result.autoApproveAll ? 'allAgentWork' : 'commands',
    );
    // Approved whether or not the goal started; only a launch that failed
    // (an error result, which carries no facts) leaves it unrecorded.
    return goal.status === 'executed'
      ? { ...goal, facts: [approvedPlan(plan)] }
      : goal;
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
  description: `Propose or replace the current plan. Pass \`objective\` as a plain document stating what to achieve, the intended approach, and a verifiable stopping condition. When approval is required, the user may approve the plan, run it as a goal (working in rounds until the stopping condition is verified), or reject it. Otherwise, it is approved as proposed. Include a goal budget only at the user’s request. Propose a new plan only when the objective, approach or requested budget changes.`,
  schema: PlanToolInputSchema,
  // A plan run as a goal answers a script the goal's run.
  returns: Schema.Union([LaunchedSchema, ToolOutputSchema]),
  execute: (input: PlanToolInput) =>
    inRunSession((call) => proposePlan(call, input)),
});
