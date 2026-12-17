// Third-party imports
import { Effect, Result, Schema } from 'effect';

// Local imports - coding agents
import {
  chooseReasoning,
  codexBackendModelId,
  EFFORT_SCALE,
  MODEL_CONFIGS,
  reasoningOnRoute,
  ReasoningEffort,
} from '@texra-ai/llm';
import { executeOutsideProject } from '@texra-ai/worldline/node';
import { ToolError } from '@texra-ai/worldline/plugins';
import { modelReleaseDate } from '@texra/model/modelReleaseDate';
import type { AgentModelOption } from '@texra/shared/pickerOptions';
import { AgentCliEffortSchema } from './agentCliModel';
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  antigravityModelRef,
  findAntigravityBinary,
} from './antigravity';
import { CLAUDE_AGENT_DEFAULT_MODEL, CLAUDE_AGENT_MODELS } from './claudeAgent';
import {
  CODEX_DEFAULT_MODEL,
  CODEX_MODELS,
  probeRouteEfforts,
} from './codexConfig';
import { findCodexBinaryPath } from './codexImport';

/** Default model for a task run by a coding agent, by registered name. */
export const EXTERNAL_AGENT_MODELS: Readonly<Record<string, string>> =
  Object.freeze({
    claude_code: CLAUDE_AGENT_DEFAULT_MODEL,
    codex: CODEX_DEFAULT_MODEL,
    antigravity: ANTIGRAVITY_DEFAULT_MODEL,
  });

/** Read a CLI's catalog only when the user chooses that agent. */
export const agentModelOptions = Effect.fn('agentModelOptions')(function* (
  agent: string,
) {
  const options: AgentModelOption[] = [];
  if (agent === 'antigravity') {
    const binary = yield* findAntigravityBinary;
    if (!binary)
      return yield* new ToolError(
        'Install the Antigravity CLI to list models.',
      );
    const result = yield* executeOutsideProject([binary, 'models'], {
      env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
      quiet: true,
      timeout: 10000,
    });
    if (!result.success)
      return yield* new ToolError(
        `Could not list Antigravity models. ${result.stderr.trim() || result.end._tag}`,
      );
    // agy models emits tab-separated ids and names. Group only explicit
    // level suffixes, preserving the exact id the CLI accepts for each.
    const groups = new Map<
      string,
      {
        label: string;
        value: string;
        variants: { level: ReasoningEffort; value: string }[];
      }
    >();
    for (const line of result.stdout.split(/\r?\n/)) {
      const [id, name] = line.split('\t');
      if (!id || !name) continue;
      const level = EFFORT_SCALE.find(
        (level) =>
          id.endsWith(`-${level}`) && name.toLowerCase().endsWith(`(${level})`),
      );
      const key = level ? id.slice(0, -level.length - 1) : id;
      const value = antigravityModelRef(id);
      const group = groups.get(key) ?? {
        label: level ? name.slice(0, -level.length - 2).trimEnd() : name,
        value,
        variants: [],
      };
      if (level) group.variants.push({ level, value });
      groups.set(key, group);
    }
    if (!groups.size)
      return yield* new ToolError(
        'No models returned by agy models. Check your Antigravity sign-in.',
      );
    options.push({ value: EXTERNAL_AGENT_MODELS[agent], label: 'CLI default' });
    for (const { label, value, variants } of groups.values()) {
      const levels = EFFORT_SCALE.filter((level) =>
        variants.some((v) => v.level === level),
      );
      options.push({
        label,
        value,
        efforts: levels.length
          ? { levels, variants, sent: variants[0].level }
          : undefined,
      });
    }
    return options;
  }

  const codex = agent === 'codex';
  const binary = codex ? yield* findCodexBinaryPath() : undefined;
  if (codex && !binary)
    return yield* new ToolError('Install the Codex CLI to list models.');
  const catalog = binary ? yield* probeRouteEfforts(binary) : undefined;
  const models = (codex ? CODEX_MODELS : CLAUDE_AGENT_MODELS)
    .map((ref) => MODEL_CONFIGS[ref])
    .sort((a, b) => modelReleaseDate(b).localeCompare(modelReleaseDate(a)));
  for (const config of models) {
    const supported = catalog?.efforts(codexBackendModelId(config));
    const levels = reasoningOnRoute(config).acceptedEfforts.filter(
      (level) =>
        (Schema.is(AgentCliEffortSchema)(level) &&
          (!supported || supported.includes(level))) ||
        (!codex && level === ReasoningEffort.NONE),
    );
    const choice = chooseReasoning(config, {}, { routeEfforts: levels });
    if (Result.isFailure(choice)) continue;
    options.push({
      value: config.ref,
      label: config.label,
      efforts: levels.length
        ? { levels, sent: choice.success.effort ?? undefined }
        : undefined,
    });
  }
  return options;
});
