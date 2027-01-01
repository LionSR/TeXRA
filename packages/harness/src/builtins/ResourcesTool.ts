/**
 * The `resources` tool: what the run's resources are now, as the process knows
 * them. It reads and changes nothing else.
 */
import { Clock, Effect, Result, Schema, Struct } from 'effect';
import { runViewOf } from '@shared/session/sessionView';
import {
  PLAN_ROUTES,
  type PlanUsageWindow,
  requestRates,
  type ModelConfig,
} from '@texra-ai/llm';

import { isEndpointPlan, PlanQuotas } from '@model/planQuotas';
import { ProjectTools } from '@agent/runtime/loop/step';
import { inToolSession } from '@agent/runtime/RunCall';
import type { ToolContextShape } from '@tools/core/ToolTypes';
import { capsOver } from '@agent/runtime/spendCap';
import { formatSpendUsd } from '@utils/text/stringUtils';
import { modelOptionsFor } from '@model/computeModelOptions';
import {
  isCurrentWindow,
  type PlanReading,
  type PlanUsage,
} from '@shared/model/planUsage';
import { isModelOptionAvailable } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { defineTool } from '@tools/core/definition';
import { registeredAgent, ToolRegistry } from '@tools/toolTable';
import { formatLocalTime } from '@utils/text/stringUtils';

/** One request's rates, USD per million tokens. */
const RatesSchema = Schema.Struct({
  input: Schema.Finite,
  cachedInput: Schema.Finite,
  output: Schema.Finite,
});

const WindowSchema = Schema.Struct({
  name: Schema.String,
  model: Schema.optionalKey(Schema.String),
  remainingPercent: Schema.Finite,
  resetsAt: Schema.optionalKey(Schema.String),
  windowMinutes: Schema.optionalKey(Schema.Finite),
});

/** What the call answers a script. */
const ResourcesReturnsSchema = Schema.Struct({
  now: Schema.String,
  models: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        billing: Schema.String,
        listedUsdPerMillionTokens: Schema.Struct({
          ...RatesSchema.fields,
          aboveInputTokens: Schema.optionalKey(
            Schema.Struct({ tokens: Schema.Finite, ...RatesSchema.fields }),
          ),
        }),
      }),
    ),
  ),
  modelsUnknown: Schema.optionalKey(Schema.String),
  plans: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        plan: Schema.String,
        on: Schema.Boolean,
        quota: Schema.Struct({
          source: Schema.String,
          asOf: Schema.optionalKey(Schema.String),
          planName: Schema.optionalKey(Schema.String),
          windows: Schema.optionalKey(Schema.Array(WindowSchema)),
          failed: Schema.optionalKey(Schema.String),
          unknown: Schema.optionalKey(Schema.String),
        }),
      }),
    ),
  ),
  plansUnknown: Schema.optionalKey(Schema.String),
  agents: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        agent: Schema.String,
        quota: Schema.Struct({
          asOf: Schema.optionalKey(Schema.String),
          windows: Schema.optionalKey(Schema.Array(WindowSchema)),
          sameAccountAs: Schema.optionalKey(Schema.String),
          unknown: Schema.optionalKey(Schema.String),
        }),
      }),
    ),
  ),
  agentsUnknown: Schema.optionalKey(Schema.String),
  spend: Schema.Struct({
    runUsd: Schema.Finite,
    treeUsd: Schema.Finite,
    caps: Schema.Array(
      Schema.Struct({
        runId: Schema.String,
        maxCostUsd: Schema.Finite,
        spentUsd: Schema.Finite,
      }),
    ),
  }),
});

const pricesOf = ({
  inputPrice,
  outputPrice,
  cacheDiscountFactor,
}: ReturnType<typeof requestRates>) => ({
  input: inputPrice,
  cachedInput: inputPrice * cacheDiscountFactor,
  output: outputPrice,
});

/** A model's listed prices on the standard tier: its flat rates, and those a
 *  prompt above its long-context threshold bills at, when it has one. */
const listedPrices = (config: ModelConfig) => {
  const long = config.longContextPricing?.aboveInputTokens;
  return {
    ...pricesOf(requestRates(config, 0)),
    ...(long !== undefined && {
      aboveInputTokens: {
        tokens: long,
        ...pricesOf(requestRates(config, long + 1)),
      },
    }),
  };
};

/** The models that can run now, in picker order. */
const modelsNow = Effect.fn('resources.models')(function* (
  read: ReturnType<typeof modelOptionsFor>,
) {
  const { enabled } = yield* read;
  const options = yield* enabled;
  return options.flatMap((option) =>
    option.availability === 'unknown-model' || !isModelOptionAvailable(option)
      ? []
      : [
          {
            id: option.model,
            billing: option.usageRoute ?? `api-key:${option.source}`,
            listedUsdPerMillionTokens: listedPrices(option.published),
          },
        ],
  );
});

const windowOf = (window: PlanUsageWindow) => ({
  name: window.name,
  ...(window.model !== undefined && { model: window.model }),
  remainingPercent: 100 - window.percentUsed,
  ...(window.resetAt !== undefined && {
    resetsAt: formatLocalTime(window.resetAt),
  }),
  ...(window.windowMinutes !== undefined && {
    windowMinutes: window.windowMinutes,
  }),
});

/** The windows of a reading that still run at `now`, or why it states none. */
const currentWindows = (
  { at, windows }: PlanReading,
  now: number,
):
  | { readonly windows: ReturnType<typeof windowOf>[] }
  | { readonly why: string } => {
  const current = windows.filter((window) => isCurrentWindow(window, now));
  return current.length > 0
    ? { windows: current.map(windowOf) }
    : {
        why: `Every quota window known has reset since it was read, at ${formatLocalTime(at)}.`,
      };
};

const windowsText = (windows: readonly ReturnType<typeof windowOf>[]) =>
  windows
    .map(
      (w) =>
        `${'model' in w ? `${w.model} ` : ''}${w.name} ${w.remainingPercent}% left${'resetsAt' in w ? `, resets ${w.resetsAt}` : ''}`,
    )
    .join('; ');

/** A plan's quota as the tool states it, and as its line says it. */
const quotaOf = (usage: PlanUsage | undefined, now: number) => {
  if (usage === undefined)
    return unknown(
      'none',
      'Nothing this process reads states the quota of this plan.',
    );
  const source = isEndpointPlan(usage.plan)
    ? 'quota endpoint'
    : 'reply headers';
  if ('windows' in usage) {
    const current = currentWindows(usage, now);
    if ('why' in current) return unknown(source, current.why);
    const asOf = formatLocalTime(usage.at);
    const { windows } = current;
    const { planName } = usage;
    return {
      quota: {
        source,
        asOf,
        ...(planName !== undefined && { planName }),
        windows,
      },
      text: `${windowsText(windows)}; from its ${source} as of ${asOf}`,
    };
  }
  return usage.unknown === 'unobserved'
    ? unknown(
        source,
        'No reply on this plan has stated its quota since the process started.',
      )
    : {
        quota: { source, failed: usage.unknown },
        text: `its ${source} failed (${usage.unknown})`,
      };
};

const unknown = (source: string, why: string) => ({
  quota: { source, unknown: why },
  text: why,
});

/** Every plan. A plan's endpoint is asked only while the plan is on. */
const plansNow = Effect.fn('resources.plans')(function* (
  call: ToolContextShape,
  read: ReturnType<typeof modelOptionsFor>,
  now: number,
) {
  const { plans } = yield* read;
  const quotas = yield* PlanQuotas;
  return yield* Effect.forEach(
    Struct.keys(PLAN_ROUTES),
    Effect.fnUntraced(function* (plan) {
      const on = plans.includes(plan);
      const { quota, text } =
        isEndpointPlan(plan) && !on
          ? unknown('quota endpoint', 'Not asked while the plan is off.')
          : quotaOf(yield* quotas.read(plan, call.env.roots.config), now);
      return { plan: { plan, on, quota }, text };
    }),
    { concurrency: 'unbounded' },
  );
});

/** Each external agent that is on and can tell its own account's quota, asked
 *  inside its plugin's services. */
const agentsNow = Effect.fn('resources.agents')(function* (now: number) {
  const tools = yield* ProjectTools;
  const reporting = [...(yield* ToolRegistry).entries.values()].flatMap(
    ({ id: plugin, externalAgents }) =>
      Object.entries(externalAgents ?? {}).flatMap(([name, { quota }]) =>
        quota === undefined ? [] : [{ plugin, name, quota }],
      ),
  );
  const asked = yield* Effect.forEach(
    reporting,
    Effect.fnUntraced(function* ({ plugin, name, quota }) {
      const registered = yield* registeredAgent({ plugin, name });
      if (!registered?.enabled) return [];
      const known = yield* tools.services(registered.owner).pipe(
        Effect.flatMap((services) => Effect.provide(quota, services)),
        Effect.scoped,
      );
      const none = (why: string) => [
        { agent: { agent: name, quota: { unknown: why } }, text: why },
      ];
      if ('unknown' in known) return none(known.unknown);
      const current = currentWindows(known, now);
      if ('why' in current) return none(current.why);
      const asOf = formatLocalTime(known.at);
      const { windows } = current;
      const { plan } = known;
      return [
        {
          agent: {
            agent: name,
            quota: {
              asOf,
              windows,
              ...(plan !== undefined && { sameAccountAs: plan }),
            },
          },
          text: `${windowsText(windows)}; from its own account${plan === undefined ? '' : `, the one ${plan} bills (one quota for both)`} as of ${asOf}`,
        },
      ];
    }),
    { concurrency: 'unbounded' },
  );
  return asked.flat();
});

/** What the call's run, and it with every run under it, have spent. */
const spendNow = Effect.fn('resources.spend')(function* (
  call: ToolContextShape,
) {
  const view = yield* (yield* SessionViewAccess).latest;
  const run = runViewOf(view, call.runId);
  return {
    runUsd: run?.usage.cost ?? 0,
    treeUsd: run?.treeUsage.cost ?? 0,
    caps: capsOver(view, call.runId),
  };
});

const runResources = Effect.fn('resources.call')(function* (
  call: ToolContextShape,
) {
  // The host's clock, read once: the answer is recorded with the call.
  const at = yield* Clock.currentTimeMillis;
  const now = formatLocalTime(at);
  const read = yield* Effect.cached(modelOptionsFor(call.env.roots.config));
  const [models, plans, agents, spend] = yield* Effect.all(
    [
      Effect.result(modelsNow(read)),
      Effect.result(plansNow(call, read, at)),
      Effect.result(agentsNow(at)),
      spendNow(call),
    ],
    { concurrency: 'unbounded' },
  );
  const lines = [`Now: ${now}`];
  if (Result.isFailure(models))
    lines.push(`Models: not known (${models.failure.message})`);
  else
    lines.push(
      'Models that can run now (billing; listed USD per million tokens input/cached input/output):',
      ...models.success.map(
        ({ id, billing, listedUsdPerMillionTokens: p }) =>
          `- ${id}: ${billing}; ${p.input}/${p.cachedInput}/${p.output}`,
      ),
    );
  if (Result.isFailure(plans))
    lines.push(`Plans: not known (${plans.failure.message})`);
  else
    lines.push(
      'Plans:',
      ...plans.success.map(
        ({ plan: { plan, on }, text }) =>
          `- ${plan} (${on ? 'on' : 'off'}): ${text}`,
      ),
    );
  if (Result.isFailure(agents))
    lines.push(`Agents' own accounts: not known (${agents.failure.message})`);
  else if (agents.success.length > 0)
    lines.push(
      "Agents' own accounts:",
      ...agents.success.map(
        ({ agent: { agent }, text }) => `- ${agent}: ${text}`,
      ),
    );
  const usd = formatSpendUsd;
  lines.push(
    `Spent: this run ${usd(spend.runUsd)}; with the runs it started ${usd(spend.treeUsd)}`,
    ...(spend.caps.length === 0
      ? ['Spend caps: none']
      : spend.caps.map(
          (cap) =>
            `Spend cap: run ${cap.runId} and the runs it started stop at ${usd(cap.maxCostUsd)}; spent ${usd(cap.spentUsd)}`,
        )),
  );
  return {
    status: 'executed' as const,
    output: lines.join('\n'),
    summary: 'Read resources',
    value: {
      now,
      ...(Result.isSuccess(models)
        ? { models: models.success }
        : { modelsUnknown: models.failure.message }),
      ...(Result.isSuccess(plans)
        ? { plans: plans.success.map(({ plan }) => plan) }
        : { plansUnknown: plans.failure.message }),
      ...(Result.isFailure(agents)
        ? { agentsUnknown: agents.failure.message }
        : agents.success.length > 0 && {
            agents: agents.success.map(({ agent }) => agent),
          }),
      spend,
    },
  };
});

export const ResourcesTool = defineTool({
  name: 'resources',
  lane: 'parallel',
  returns: ResourcesReturnsSchema,
  description: `Read the resources you have now. Takes no arguments and changes nothing.

It answers:
- \`now\`: the current time in this machine's zone: ISO 8601 with its UTC offset, then the zone's name in brackets. Every time in the answer is written the same way.
- \`models\`: the models a run can use now, each with \`billing\` (the subscription plan its next request is paid by, or \`api-key:<provider>\`) and its listed prices in US dollars per million tokens (input, cached input, output; \`aboveInputTokens\` when a longer prompt is billed at other rates). A request paid by a plan costs nothing per token; the listed prices are what the provider's API key is billed.
- \`plans\`: each subscription plan, whether it carries requests now (\`on\`), and what is known of its quota: each window's share remaining and when it resets, with \`asOf\`, when that was learned and from which \`source\`. A plan's quota endpoint is asked at most every 30 seconds; a plan whose replies state its quota is known only as of its last reply, which may be long ago. \`failed\` names why a quota read gave nothing; \`unknown\` says why nothing is known.
- \`agents\`: each coding agent that is on and reports the quota of the account it signs in with: each window's share remaining and when it resets, as of \`asOf\`, or \`unknown\` with why nothing is known. \`sameAccountAs\` names the plan above that bills the same account: the agent and the plan draw on one quota, not two. An agent's CLI is asked at most once a minute. An agent that reports none is not listed.
- \`spend\`: what this run has spent in US dollars (\`runUsd\`), and with every run it started (\`treeUsd\`), and \`caps\`: each spend cap this run or a run it belongs to was started with; that run and the runs it started are stopped once their spend reaches \`maxCostUsd\`.

A field that could not be read is replaced by one that says why (\`modelsUnknown\`, \`plansUnknown\`, \`agentsUnknown\`).`,
  schema: Schema.Struct({}),
  execute: () => inToolSession(runResources),
});
