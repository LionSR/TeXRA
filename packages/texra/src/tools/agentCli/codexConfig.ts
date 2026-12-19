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
import { DEFAULT_AGENT_MODEL } from '@texra/model/curatedModels';
import {
  codexBackendModelId,
  EFFORT_SCALE,
  isCodexModel,
  type ModelRef,
  ReasoningEffort,
  ReasoningEffortSchema,
} from '@texra-ai/llm';
import { executeOutsideProject } from '@texra-ai/worldline/node';
import {
  AgentCliEffortSchema,
  agentCliModelOptions,
  agentCliReasoning,
  listedAgentCliModels,
  selectAgentCliModel,
  type AgentCliEffort,
  type AgentCliModelRule,
} from './agentCliModel';
import { findCodexBinaryPath } from './codexImport';
import {
  ToolError,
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

/** Codex starts on the same subscription-eligible model as the launcher. */
export const CODEX_DEFAULT_MODEL: ModelRef = DEFAULT_AGENT_MODEL;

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

/** A probe's answer, and whether it is kept: a timeout, a failed spawn or
 *  an unreadable catalog says nothing about the binary, so a later call
 *  asks again instead of capping the level for good. */
interface ProbedEfforts {
  readonly efforts: (slug: string) => readonly ReasoningEffort[];
  readonly kept: boolean;
}

/** Decode entries separately so one malformed model cannot hide the others. */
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

/** One read of the installed binary answers for every model in the picker. */
const probeRouteEfforts = Effect.fn('codexConfig.probeRouteEfforts')(function* (
  binaryPath: string,
): Effect.fn.Return<ProbedEfforts, never, ChildProcessSpawner> {
  const result = yield* executeOutsideProject(
    [binaryPath, 'debug', 'models', '--bundled'],
    { quiet: true, timeout: 5_000 },
  );
  if (result.end._tag === 'TimedOut' || result.end._tag === 'NotStarted') {
    yield* Effect.logWarning(
      'Codex reasoning-level probe failed; not caching the result',
    ).pipe(
      Effect.annotateLogs({
        data: {
          binaryPath,
          end: result.end,
          stderr: result.stderr,
        },
      }),
      withLogChannel(CHANNEL),
    );
    return { efforts: () => UNPROBED_ROUTE_EFFORTS, kept: false };
  }
  if (!result.success) {
    yield* Effect.logWarning(
      'Codex reasoning-level probe did not succeed; caching the unprobed levels',
    ).pipe(
      Effect.annotateLogs({
        data: { binaryPath, end: result.end, stderr: result.stderr },
      }),
      withLogChannel(CHANNEL),
    );
    return { efforts: () => UNPROBED_ROUTE_EFFORTS, kept: true };
  }
  const catalog = Schema.decodeUnknownOption(BundledCodexCatalogSchema)(
    result.stdout,
  );
  if (Option.isNone(catalog)) {
    yield* logFailure(
      CHANNEL,
      'Codex reasoning-level probe returned unreadable catalog',
    )({ binaryPath });
    return { efforts: () => UNPROBED_ROUTE_EFFORTS, kept: false };
  }
  const bySlug = new Map<string, readonly ReasoningEffort[]>();
  let kept = true;
  for (const raw of catalog.value.models) {
    const entry = Schema.decodeUnknownOption(BundledCodexModelSchema)(raw);
    if (Option.isNone(entry)) {
      kept = false;
      yield* Effect.logWarning(
        'Unreadable Codex model entry. Using the unprobed reasoning levels for it.',
      ).pipe(withLogChannel(CHANNEL));
      continue;
    }
    const levels = (entry.value.supported_reasoning_levels ?? [])
      .map((level) =>
        Predicate.hasProperty(level, 'effort') ? level.effort : undefined,
      )
      .filter(Schema.is(ReasoningEffortSchema));
    if (levels.length) bySlug.set(entry.value.slug, levels);
  }
  return {
    efforts: (slug) => bySlug.get(slug) ?? UNPROBED_ROUTE_EFFORTS,
    kept,
  };
});

/** Concurrent launches on the same binary share one catalog read. */
export class CodexRouteEfforts extends Context.Service<
  CodexRouteEfforts,
  Cache.Cache<string, ProbedEfforts>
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
  const probed = yield* Cache.get(yield* CodexRouteEfforts, binaryPath);
  return probed.efforts(slug);
});

/** The models a person picks from for a Codex launch, each with the levels
 *  the installed CLI reports for it. */
export const codexModelOptions = Effect.fn('codexModelOptions')(function* () {
  const binary = yield* findCodexBinaryPath();
  if (!binary)
    return yield* new ToolError('Install the Codex CLI to list models.');
  const catalog = yield* probeRouteEfforts(binary);
  return agentCliModelOptions(
    CODEX_MODELS,
    (config, level) =>
      Schema.is(AgentCliEffortSchema)(level) &&
      catalog.efforts(codexBackendModelId(config)).includes(level),
  );
});
