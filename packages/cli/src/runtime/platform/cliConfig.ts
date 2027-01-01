// Third-party imports
import { Effect, Predicate, Result, Schema } from 'effect';

// Local imports - platform
import { MODEL_CONFIGS, modelConfig } from '@texra-ai/llm';
import { mcpConfigPathOf, readMcpConfig } from '@texra-ai/worldline/host';
import { Settings, type ConfigProvider } from '@texra-ai/worldline/plugins';
import {
  JsonConfigProvider,
  nodeFileServices,
  type JsonStore,
} from '@texra-ai/worldline/node';

// Local imports - shared
import { openTexraConfigStores } from '@texra/platform/defaults/nodeStores';
import {
  CLI_CHAT_SETTING,
  CLI_MODEL_SETTING,
  CLI_RUN_SETTING,
  TEXRA_SETTINGS,
} from '@texra/shared/settings/texraSettings';

/** The `texra.*` command sections: `texra.chat` and `texra.run`. */
const COMMAND_SECTIONS = {
  chat: CLI_CHAT_SETTING,
  run: CLI_RUN_SETTING,
} as const;
type CliCommandRole = keyof typeof COMMAND_SECTIONS;

function normalizeCliModelLookupKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]/g, '');
}

function modelLookupKeys(id: string): string[] {
  const config = modelConfig(id);
  return [id, config?.id, config?.label].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
}

/** What a command says of a model argument {@link resolveKnownCliModelId}
 *  does not know, naming the listing that holds every id it takes. */
export const unknownCliModelMessage = (model: string): string =>
  `Model not found: ${model}. Use an id from \`texra models list --all\`.`;

/**
 * The model string a CLI argument names: a model reference with optional
 * `@effort`/`+mode` as given, or an unambiguous spelling of a model's API id or label
 * (`grok-4.7`, `Opus 5.6`).
 */
export function resolveKnownCliModelId(model: string): string | undefined {
  const trimmed = model.trim();
  if (!trimmed) return undefined;
  if (modelConfig(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  const ids = Object.keys(MODEL_CONFIGS);
  const exactIdMatch = ids.find((id) => id.toLowerCase() === lower);
  if (exactIdMatch) return exactIdMatch;

  const exactTextMatches = ids.filter((id) =>
    modelLookupKeys(id).some((key) => key.toLowerCase() === lower),
  );
  if (exactTextMatches.length === 1) return exactTextMatches[0];
  if (exactTextMatches.length > 1) return undefined;

  const normalized = normalizeCliModelLookupKey(trimmed);
  if (!normalized) return undefined;
  const normalizedMatches = ids.filter((id) =>
    modelLookupKeys(id).some(
      (key) => normalizeCliModelLookupKey(key) === normalized,
    ),
  );
  return normalizedMatches.length === 1 ? normalizedMatches[0] : undefined;
}

/**
 * The model for one command: its own `texra.chat` / `texra.run` section over
 * the top-level `texra.model` row.
 */
export function cliCommandModel(
  config: ConfigProvider,
  role: CliCommandRole,
): string | undefined {
  return (
    Settings.get(config, COMMAND_SECTIONS[role])?.model ??
    Settings.get(config, CLI_MODEL_SETTING)
  );
}

/**
 * Names the members of the project file's command sections that no command
 * reads (a typo such as `texra.chat.modle`): the section's row ignores them,
 * so they silently never apply. The file's unknown keys and rejected values
 * are named by the shared open (`openTexraConfigStores`).
 */
function commandSectionWarnings(store: JsonStore): string[] {
  return [CLI_CHAT_SETTING, CLI_RUN_SETTING].flatMap((row) => {
    const key = TEXRA_SETTINGS.catalog.storedKey(row.key);
    const value = store.get(key);
    if (
      !Predicate.isObject(value) ||
      Result.isFailure(Schema.decodeUnknownResult(row.schema)(value))
    )
      return [];
    const members = Schema.required(row.schema).fields;
    return Object.keys(value)
      .filter((member) => !Object.hasOwn(members, member))
      .map(
        (member) =>
          `Ignoring unknown ${store.filePath} key "${key}.${member}".`,
      );
  });
}

/**
 * The process's one config provider, opened before the command's runtime
 * exists, with what the open found. `degradations` is a config file that
 * could not be used at all and entries that cannot apply, so it is printed
 * even under `--quiet`; `warnings` is the routine problems only the CLI reads
 * (its command sections, its MCP server file).
 */
export const loadCliStartupConfig = Effect.fn('loadCliStartupConfig')(
  function* (cwd: string, storageRoot: string) {
    const { catalog } = TEXRA_SETTINGS;
    const { stores, warnings: degradations } = yield* openTexraConfigStores(
      catalog,
      storageRoot,
      cwd,
    );
    // The user's MCP server config, which only a run declaring MCP tools
    // otherwise reads: a broken file warns here, not first mid-run.
    const mcpConfig = yield* readMcpConfig(mcpConfigPathOf(storageRoot));
    return {
      config: new JsonConfigProvider(stores),
      warnings: [
        ...commandSectionWarnings(stores.workspace),
        ...(mcpConfig?.warnings ?? []),
      ],
      degradations,
    };
  },
  Effect.provide(nodeFileServices),
);
