import {
  Cache,
  Context,
  Duration,
  Effect,
  Exit,
  Layer,
  Option,
  Predicate,
  Schema,
} from 'effect';

// Local imports - agent config
import {
  codexBackendModelId,
  EFFORT_SCALE,
  isCodexModel,
  type ModelRef,
  ReasoningEffort,
} from '@texra-ai/llm';
import { executeCommand } from '@texra-ai/worldline/node';
import {
  agentCliReasoning,
  listedAgentCliModels,
  selectAgentCliModel,
  type AgentCliEffort,
  type AgentCliModelRule,
} from './agentCliModel';
import {
  type ToolError,
  logFailure,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Type-only imports
import type { ModelReasoningEffort } from '@openai/codex-sdk';

const CHANNEL = 'codexConfig';

/** Compile-time guard: every agent CLI effort is a level the Codex SDK takes. */
type _AssertTrue<T extends true> = T;
type _CodexEffortsAccepted = _AssertTrue<
  `${AgentCliEffort}` extends ModelReasoningEffort ? true : false
>;

const CODEX_MODEL_RULE: AgentCliModelRule = {
  cli: 'Codex',
  eligible: isCodexModel,
  requirement: 'a non-retired OpenAI model served by the Codex backend',
};

/** The current models the `codex` tool's `model` input lists. */
export const CODEX_MODELS = listedAgentCliModels(CODEX_MODEL_RULE);

/**
 * The model a Codex call runs when it names none: the newest Codex model. llm-zoo records no release
 * date, so "newest" is not derivable from the registry;
 * `PinnedModels.vitest.ts` checks it is live.
 */
export const CODEX_DEFAULT_MODEL: ModelRef = 'openai/gpt-6.1-sol';

// ============================================================================
// Model and effort
// ============================================================================

/** What one Codex thread runs: the backend slug and the effort to send. */
interface CodexRun {
  /** The model's llm-zoo reference, the run's model label. */
  readonly ref: string;
  /** The Codex backend's model slug (`--model`). */
  readonly slug: string;
  readonly effort: AgentCliEffort | undefined;
  /** Why the effort differs from the one asked for, for the run's log. */
  readonly note: string | undefined;
}

/**
 * The route ceiling when the installed CLI's own levels are unknown: every
 * level up to `high`, which every Codex runtime accepts. Older runtimes
 * reject `xhigh` although the SDK type lists it.
 */
const UNPROBED_ROUTE_EFFORTS: readonly ReasoningEffort[] = EFFORT_SCALE.slice(
  0,
  EFFORT_SCALE.indexOf(ReasoningEffort.HIGH) + 1,
);

/**
 * The run a Codex call asks for: its own model and effort, else the
 * defaults, through the reasoning policy. A level above `high` is kept only when the installed CLI
 * (`binaryPath`) reports it for the model's slug, so other levels never wait
 * on a slow or hung Codex binary.
 */
export const codexRun = Effect.fn('codexConfig.codexRun')(function* (
  binaryPath: string | undefined,
  input: {
    readonly model?: string | null;
    readonly effort?: AgentCliEffort | null;
  },
): Effect.fn.Return<CodexRun, ToolError, CodexRouteEfforts> {
  const selection = yield* selectAgentCliModel(
    input.model ?? CODEX_DEFAULT_MODEL,
    CODEX_MODEL_RULE,
  );
  const asked = input.effort ?? undefined;
  const slug = codexBackendModelId(selection.config);
  const uncapped = yield* agentCliReasoning(selection, asked);
  const { effort } = uncapped.choice;
  const resolved =
    effort === null || UNPROBED_ROUTE_EFFORTS.includes(effort)
      ? uncapped
      : yield* codexRouteEfforts(binaryPath, slug).pipe(
          Effect.flatMap((routeEfforts) =>
            agentCliReasoning(selection, asked, routeEfforts),
          ),
        );
  return {
    ref: selection.config.ref,
    slug,
    effort: resolved.effort,
    note: resolved.choice.note,
  };
});

// ============================================================================
// Reasoning-level probe
//
// The installed Codex runtime reports the levels it serves for each model
// slug (`codex debug models --bundled`); those are the route's ceiling.
// ============================================================================

/** A binary and a model slug: what one probe asks. */
interface RouteKey {
  readonly binaryPath: string;
  readonly slug: string;
}

/** A probe's answer, and whether it is kept: a timeout, a failed spawn or
 *  an unreadable catalog says nothing about the binary, so a later call
 *  asks again instead of capping the level for good. */
interface ProbedEfforts {
  readonly efforts: readonly ReasoningEffort[];
  readonly kept: boolean;
}

/** Just the shape `catalogEfforts` depends on — a `models` array. Model
 *  entries stay `unknown` here and only the one for the asked slug is
 *  decoded, so one malformed entry elsewhere in the catalog can't take down
 *  a lookup for a model it doesn't concern. */
const BundledCodexCatalogSchema = Schema.fromJsonString(
  Schema.Struct({ models: Schema.Array(Schema.Unknown) }),
);

/** One catalog entry. The levels stay `unknown` and a null list is allowed,
 *  so a level with no recognised `effort` is filtered out rather than failing
 *  the whole entry; only a list that is not an array makes it unreadable. */
const BundledCodexModelSchema = Schema.Struct({
  slug: Schema.String,
  supported_reasoning_levels: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Unknown)),
  ),
});

const isReasoningEffort = (value: unknown): value is ReasoningEffort =>
  EFFORT_SCALE.some((effort) => effort === value);

/**
 * The levels the catalog lists for `slug`: `undefined` when the catalog or
 * the slug's entry is unreadable, the unprobed ceiling when the slug is
 * absent or lists none.
 */
function catalogEfforts(
  stdout: string,
  slug: string,
): readonly ReasoningEffort[] | undefined {
  const catalog = Schema.decodeUnknownOption(BundledCodexCatalogSchema)(stdout);
  if (Option.isNone(catalog)) return undefined;
  const raw = catalog.value.models.find(
    (item) => Predicate.hasProperty(item, 'slug') && item.slug === slug,
  );
  if (raw === undefined) return UNPROBED_ROUTE_EFFORTS;
  const entry = Schema.decodeUnknownOption(BundledCodexModelSchema)(raw);
  if (Option.isNone(entry)) return undefined;
  const efforts = (entry.value.supported_reasoning_levels ?? [])
    .map((level) =>
      Predicate.hasProperty(level, 'effort') ? level.effort : undefined,
    )
    .filter(isReasoningEffort);
  return efforts.length > 0 ? efforts : UNPROBED_ROUTE_EFFORTS;
}

const probeRouteEfforts = Effect.fn('codexConfig.probeRouteEfforts')(function* (
  key: RouteKey,
): Effect.fn.Return<ProbedEfforts, never, ChildProcessSpawner> {
  const { binaryPath, slug } = key;
  const result = yield* executeCommand(
    [binaryPath, 'debug', 'models', '--bundled'],
    // A capability probe of the binary itself, from any directory.
    { quiet: true, timeout: 5_000, cwd: process.cwd() },
  );
  if (
    result.end._tag === 'TimedOut' ||
    (result.end._tag === 'NoExit' && result.end.why === 'spawn')
  ) {
    yield* Effect.logWarning(
      'Codex reasoning-level probe failed; not caching the result',
    ).pipe(
      Effect.annotateLogs({
        data: {
          binaryPath,
          slug,
          end: result.end,
          stderr: result.stderr,
        },
      }),
      withLogChannel(CHANNEL),
    );
    return { efforts: UNPROBED_ROUTE_EFFORTS, kept: false };
  }
  if (!result.success) {
    yield* Effect.logWarning(
      'Codex reasoning-level probe did not succeed; caching the unprobed levels',
    ).pipe(
      Effect.annotateLogs({
        data: { binaryPath, slug, end: result.end, stderr: result.stderr },
      }),
      withLogChannel(CHANNEL),
    );
    return { efforts: UNPROBED_ROUTE_EFFORTS, kept: true };
  }
  const efforts = catalogEfforts(result.stdout, slug);
  if (efforts == null) {
    yield* logFailure(
      CHANNEL,
      'Codex reasoning-level probe returned unreadable catalog',
    )({ binaryPath, slug });
    return { efforts: UNPROBED_ROUTE_EFFORTS, kept: false };
  }
  return { efforts, kept: true };
});

/**
 * The levels each binary and slug answered, kept while the codex plugin's
 * process layer is up (its `processLayer` serves
 * {@link codexRouteEffortsLayer}): a probe is a spawn of up to five seconds.
 * Concurrent launches on one binary and slug share one probe instead of
 * each spawning their own `codex debug models`.
 */
export class CodexRouteEfforts extends Context.Service<
  CodexRouteEfforts,
  Cache.Cache<RouteKey, ProbedEfforts>
>()('@texra-ai/texra/tools/CodexRouteEfforts') {}

export const codexRouteEffortsLayer = Layer.effect(
  CodexRouteEfforts,
  Cache.makeWith(probeRouteEfforts, {
    capacity: Number.POSITIVE_INFINITY,
    timeToLive: (exit) =>
      Exit.isSuccess(exit) && exit.value.kept
        ? Duration.infinity
        : Duration.zero,
  }),
);

/**
 * The reasoning levels the resolved Codex runtime serves for `slug`, capped
 * at `high` when unknown.
 */
const codexRouteEfforts = Effect.fn('codexConfig.codexRouteEfforts')(function* (
  binaryPath: string | undefined,
  slug: string,
): Effect.fn.Return<readonly ReasoningEffort[], never, CodexRouteEfforts> {
  if (!binaryPath) return UNPROBED_ROUTE_EFFORTS;
  const probed = yield* Cache.get(yield* CodexRouteEfforts, {
    binaryPath,
    slug,
  });
  return probed.efforts;
});
