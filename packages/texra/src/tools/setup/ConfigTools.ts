/**
 * Read and update TeXRA's `texra.*` configuration during onboarding.
 *
 * Two narrow tools: `read_config` (read-only) and `update_config` (writes,
 * gated by a strict per-key allowlist). Together they let the setup
 * assistant teach the user about a setting, show its current value, and
 * change it transparently — without giving an LLM unfettered write access
 * to arbitrary configuration. Anything outside the allowlist must still be
 * edited through the regular host settings surface.
 */

import { Effect, Schema } from 'effect';

import {
  ToolContext,
  executed,
  nullishWithDefault,
  ToolError,
  defineTool,
  Settings,
  type ConfigProvider,
} from '@texra-ai/worldline/plugins';
import {
  MAX_IMAGE_DIMENSION_SETTING,
  type SettingRow,
} from '@texra-ai/worldline/schemas';
import {
  BIB_DEFAULT_PATH_SETTING,
  SOX_PATH_SETTING,
  TIKZ_INPUT_DIRECTORY_SETTING,
} from '@texra/shared/settings/texraSettings';

/**
 * The rows `update_config` may write, by the key the model names
 * (`texra.bib.defaultPath`). Read access (`read_config`) is open across all
 * `texra.*` keys, but writes are limited to these rows so a hallucinated
 * payload cannot flip an arbitrary setting; each row's schema validates the
 * value and its description explains it.
 */
const ROWS = [
  BIB_DEFAULT_PATH_SETTING,
  SOX_PATH_SETTING,
  TIKZ_INPUT_DIRECTORY_SETTING,
  MAX_IMAGE_DIMENSION_SETTING,
] as const;

/** A key the model may name: `texra.` (the prefix `read_config` requires)
 *  and one of the rows' own keys, so the input schema's type is the four
 *  literals, not `string`. */
type UpdatableKey = `texra.${(typeof ROWS)[number]['key']}`;

const keyOf = (row: (typeof ROWS)[number]): UpdatableKey => `texra.${row.key}`;

const UPDATABLE_ROWS: ReadonlyMap<UpdatableKey, SettingRow> = new Map(
  ROWS.map((row) => [keyOf(row), row]),
);

const UPDATABLE_KEYS = ROWS.map(keyOf);

const ALLOWLIST_TEXT = UPDATABLE_KEYS.map((key) => `- \`${key}\``).join('\n');

/**
 * A key's value as the workspace holds it: the stored value of the scope
 * that answers, or the row's default when absent. Not
 * `Settings.get`: the key may name no catalog row, and a malformed value is
 * shown rather than replaced by its default, so the setup agent sees what
 * the workspace holds.
 */
function shownValue(config: ConfigProvider, key: string): unknown {
  const stored = config.get(key);
  return stored === undefined ? config.catalog.defaultOf(key) : stored;
}

const ReadConfigInputSchema = Schema.Struct({
  key: Schema.String.check(Schema.isMinLength(1))
    .check(Schema.isPattern(/^texra\./))
    .annotate({
      description:
        'Configuration key starting with "texra." (e.g. texra.bib.defaultPath).',
    }),
});

type ReadConfigInput = typeof ReadConfigInputSchema.Type;

export const ReadConfigTool = defineTool({
  name: 'read_config',
  // A function of scripts: offered with the script tool, never sent.
  scriptGlobal: { positional: 'key', withScript: true },
  description: `Read the effective value of a TeXRA configuration key.

Accepts any key starting with \`texra.\`. Returns the current resolved value (workspace value if set, else user, else default).`,
  schema: ReadConfigInputSchema,
  execute: Effect.fn('ConfigTools.execute')(function* (input: ReadConfigInput) {
    const { config } = (yield* ToolContext).env.roots;
    const key = input.key.slice(`${config.catalog.namespace}.`.length);
    const json =
      JSON.stringify(shownValue(config, key), null, 2) ?? 'undefined';
    const description = config.catalog.byKey(key)?.description;
    return executed(
      `${input.key}:\n${json}${description ? `\n\n${description}` : ''}`,
      `Read ${input.key}`,
    );
  }),
});

const UpdateConfigInputSchema = Schema.Struct({
  key: Schema.Literals(UPDATABLE_KEYS).annotate({
    description: `Configuration key to update. Must be on the setup allowlist:\n${ALLOWLIST_TEXT}`,
  }),
  value: Schema.Unknown.annotate({
    description:
      "New value, validated against the setting's schema. Call read_config first to see what the setting controls.",
  }),
  target: nullishWithDefault(
    Schema.Literals(['user', 'workspace']),
    'user',
    '"user" (default) updates the global setting shared across workspaces. "workspace" scopes the change to the current workspace only.',
  ),
});

type UpdateConfigInput = typeof UpdateConfigInputSchema.Type;

const updateConfig = Effect.fn('UpdateConfigTool.execute')(function* (
  input: UpdateConfigInput,
) {
  const { roots } = (yield* ToolContext).env;
  // The input's key literals are this map's keys, so every decoded key has
  // a row.
  const row = UPDATABLE_ROWS.get(input.key);
  if (row === undefined)
    return yield* new ToolError(`${input.key} is not on the allowlist.`);
  // The value as given, without the row's decoding default to stand in.
  const value = yield* Schema.decodeUnknownEffect(Schema.toType(row.schema))(
    input.value,
  ).pipe(
    Effect.mapError(
      (error) =>
        new ToolError(
          `Value rejected for ${input.key}: ${error.message}. ${row.description}`,
        ),
    ),
  );

  const previous = shownValue(roots.config, row.key);
  const target = input.target === 'workspace' ? 'workspace' : 'global';
  yield* Settings.set(roots.config, row, value, target);

  const before = JSON.stringify(previous);
  const after = JSON.stringify(value);
  // The project's own value answers before the user's.
  const now = JSON.stringify(shownValue(roots.config, row.key));
  return executed(
    now === after
      ? `Updated ${input.key} (${input.target} scope): ${before ?? 'undefined'} → ${after}.`
      : `Saved ${after} for ${input.key} (${input.target} scope), but this project sets its own value, ${now}, which still applies here. To change it, use target "workspace".`,
    `Updated ${input.key} (${input.target})`,
  );
});

export const UpdateConfigTool = defineTool({
  name: 'update_config',
  // A function of scripts: offered with the script tool, never sent.
  scriptGlobal: { positional: 'key', withScript: true },
  requiresApproval: true,
  description: `Update a TeXRA configuration value (allowlisted keys only).

Each change requires user approval. Set \`target\` to \`"workspace"\` to scope the setting to this project (e.g. a project-local bib path). The default \`"user"\` applies to every project.

Allowlisted keys:
${ALLOWLIST_TEXT}

Anything outside this list must be changed through the host's regular configuration surface.`,
  schema: UpdateConfigInputSchema,
  execute: updateConfig,
});
