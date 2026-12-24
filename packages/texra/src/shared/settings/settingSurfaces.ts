/**
 * Where TeXRA shows a setting. The harness catalog says what a setting is
 * (`SettingRow`: key, schema, slot, copy); this module says which of TeXRA's
 * settings UIs render it: the extension/desktop settings view, the CLI
 * `/config` panel and the Models tab's per-provider controls. TeXRA's own rows
 * carry their placement inline (`TexraSettingRow`); the harness's rows get
 * theirs from {@link HARNESS_ROW_SURFACES}, keyed by the row's key, which
 * `texraSettings.ts` joins onto the catalog. "Shown" is a placement and
 * nothing else.
 */

// Third-party imports
import { Schema } from 'effect';

// Local imports
import {
  AGENT_SKILLS_ENABLED_SETTING,
  APPROVAL_POLICY_SETTING,
  CHILD_RUN_CONCURRENCY_BUDGET_SETTING,
  MODEL_COMPACTION_THRESHOLD_SETTING,
  MODEL_RETRY_AT_RESET_SETTING,
  MODEL_RETRY_MAX_ATTEMPTS_SETTING,
  type HarnessRowKey,
  type SettingRow,
  DASHSCOPE_REGION_SETTING,
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
  GIT_AUTHOR_EMAIL_SETTING,
  GIT_AUTHOR_NAME_SETTING,
  GIT_MARK_COMMITS_SETTING,
  GLM_REGION_SETTING,
  GOOGLE_INTERACTIONS_SERVER_STATE_SETTING,
  HELPER_MODEL_SETTING,
  MEMORY_ENABLED_SETTING,
  MINIMAX_REGION_SETTING,
  MOONSHOT_REGION_SETTING,
  OPENAI_FAST_TIER_SETTING,
  PROVIDER_ENDPOINT_SETTINGS,
  WEBSOCKET_OPENAI_SETTING,
  MAX_IMAGE_DIMENSION_SETTING,
  SAVE_MODEL_IO_SETTING,
  PLAN_SETTINGS,
  SUGGEST_FOLLOW_UPS_SETTING,
} from '@texra-ai/worldline/schemas';
import { KEY_PAGES } from '@texra/shared/model/keyPages';

/**
 * One provider's control in the Models tab. `label` and `description` default
 * to the row's `title` and `description`, so a toggle whose Models-tab copy is
 * the row's own is written once.
 */
interface ModelsTabSurface {
  /** Canonical provider id whose expanded settings show this control. */
  readonly provider: string;
  readonly label?: string;
  readonly description?: string;
  /** A page the control points to, shown after its description. */
  readonly link?: { readonly url: string; readonly label: string };
}

/** The groups the CLI `/config` panel lists its rows under; it labels each
 *  (`configCategories.ts`). */
export const CliConfigGroupSchema = Schema.Literals([
  'git',
  'agents',
  'model',
  'latexdiff',
  'tools',
]);
export type CliConfigGroup = typeof CliConfigGroupSchema.Type;

/** The page of the settings view's host state that carries a row's value:
 *  `models` for a row in the Models page's own data, else `settings`. */
type SettingsViewPlacement = 'settings' | 'models';

/** The TeXRA UIs that render a row. */
interface SettingSurfaces {
  /**
   * Rendered by the extension/desktop settings view, which may write the row
   * through the generic `updateStateSetting` procedure. It names the page that
   * carries the row's value.
   */
  readonly settingsView?: SettingsViewPlacement;
  /** Listed as an editable row in the CLI `/config` panel, under this group. */
  readonly cliConfig?: CliConfigGroup;
  /** Shown as a per-provider toggle in the Models tab. */
  readonly model?: ModelsTabSurface;
}

/** Where and how TeXRA shows a row: the UIs that render it, and what a
 *  write entails. */
interface Placement {
  readonly surfaces: SettingSurfaces;
  /** Writing the row changes which models are available or how they route,
   *  so the settings write handlers have hosts recompute their cached model
   *  options. */
  readonly invalidatesModelOptions?: true;
  /** The CLI's `/config` edits the row in its skills form. */
  readonly skillsForm?: true;
}

/** A catalog row at least one TeXRA UI renders, with where and how. */
export type TexraSettingRow<A = unknown> = SettingRow<A> & Placement;

/** A row the extension/desktop settings view owns the write path for. */
export type SettingsViewRow = TexraSettingRow & {
  readonly surfaces: SettingSurfaces & {
    readonly settingsView: SettingsViewPlacement;
  };
};

/** A row in the settings view and in one `/config` group. */
const shown = (
  settingsView: SettingsViewPlacement,
  cliConfig: CliConfigGroup,
): Placement =>
  Object.freeze({ surfaces: Object.freeze({ settingsView, cliConfig }) });
/** One of the rows the `/config` skills form edits as a list. */
const SKILLS_FORM: Placement = Object.freeze({
  ...shown('settings', 'tools'),
  skillsForm: true,
});
/** Every backend's custom-endpoint row: on the profile page and in `/config`. */
const ENDPOINT_PLACEMENTS = Object.fromEntries(
  PROVIDER_ENDPOINT_SETTINGS.map((row) => [row.key, shown('models', 'model')]),
  // cast: one entry per endpoint row, under that row's key.
) as Record<(typeof PROVIDER_ENDPOINT_SETTINGS)[number]['key'], Placement>;

/** A provider toggle on the profile page, in `/config` and in the Models tab. */
function providerToggle(
  model: ModelsTabSurface,
  invalidatesModelOptions?: true,
): Placement {
  return Object.freeze({
    ...(invalidatesModelOptions && { invalidatesModelOptions }),
    surfaces: Object.freeze({
      settingsView: 'models',
      cliConfig: 'model',
      model: Object.freeze({
        ...model,
        ...(model.link && { link: Object.freeze({ ...model.link }) }),
      }),
    }),
  });
}

/**
 * Where TeXRA shows each harness row, by the row's key, or `null` for a row
 * no TeXRA UI shows. Total over the harness's rows, so a row added without a
 * decision here, or a placement for a key no row has, fails to compile.
 */
export const HARNESS_ROW_SURFACES: Readonly<
  Record<HarnessRowKey, Placement | null>
> = Object.freeze({
  // --- Config-file-backed rows ---------------------------------------------
  [CHILD_RUN_CONCURRENCY_BUDGET_SETTING.key]: shown('settings', 'agents'),
  [GOOGLE_INTERACTIONS_SERVER_STATE_SETTING.key]: Object.freeze({
    surfaces: Object.freeze({
      settingsView: 'models',
      model: Object.freeze({ provider: 'google' }),
    }),
  }),
  [OPENAI_FAST_TIER_SETTING.key]: providerToggle({ provider: 'openai' }),
  [MODEL_COMPACTION_THRESHOLD_SETTING.key]: shown('settings', 'model'),
  [MODEL_RETRY_MAX_ATTEMPTS_SETTING.key]: shown('settings', 'model'),
  [MODEL_RETRY_AT_RESET_SETTING.key]: shown('settings', 'model'),
  [SUGGEST_FOLLOW_UPS_SETTING.key]: shown('settings', 'agents'),
  // The subscription switches have their own controls on the Models page.
  [PLAN_SETTINGS['chatgpt-subscription'].key]: null,
  [PLAN_SETTINGS['xai-subscription'].key]: null,
  // Written by the setup assistant's `update_config`, read by their tools.
  [MAX_IMAGE_DIMENSION_SETTING.key]: null,
  // Debugging switches, set in `config.json`.
  [SAVE_MODEL_IO_SETTING.key]: null,
  [AGENT_SKILLS_ENABLED_SETTING.key]: shown('settings', 'tools'),
  [APPROVAL_POLICY_SETTING.key]: shown('settings', 'tools'),

  // --- Git ------------------------------------------------------------------
  [GIT_MARK_COMMITS_SETTING.key]: shown('settings', 'git'),
  [GIT_AUTHOR_NAME_SETTING.key]: shown('settings', 'git'),
  [GIT_AUTHOR_EMAIL_SETTING.key]: shown('settings', 'git'),

  // --- Memory ----------------------------------------------------------------
  // Memory has no `/config` row.
  [MEMORY_ENABLED_SETTING.key]: Object.freeze({
    surfaces: Object.freeze({ settingsView: 'settings' }),
  }),

  // --- Providers --------------------------------------------------------------
  [WEBSOCKET_OPENAI_SETTING.key]: providerToggle({
    provider: 'openai',
    label: 'WebSocket transport',
    description:
      'Lower latency when a task makes many tool calls. Not available with a custom endpoint.',
  }),
  ...ENDPOINT_PLACEMENTS,
  [HELPER_MODEL_SETTING.key]: Object.freeze({
    surfaces: Object.freeze({ settingsView: 'models' }),
  }),
  [PLAN_SETTINGS['kimi-code-subscription'].key]: providerToggle(
    { provider: 'kimiCode', label: 'Use Kimi Code' },
    true,
  ),
  [MOONSHOT_REGION_SETTING.key]: providerToggle({
    provider: MOONSHOT_REGION_SETTING.provider,
    link: {
      url: KEY_PAGES.moonshot.international,
      label: 'International console',
    },
  }),
  [DASHSCOPE_REGION_SETTING.key]: providerToggle({
    provider: DASHSCOPE_REGION_SETTING.provider,
  }),
  [MINIMAX_REGION_SETTING.key]: providerToggle({
    provider: MINIMAX_REGION_SETTING.provider,
    link: { url: KEY_PAGES.minimax.international, label: 'Get API key' },
  }),
  [GLM_REGION_SETTING.key]: providerToggle({
    provider: GLM_REGION_SETTING.provider,
    link: { url: KEY_PAGES.glm.china, label: 'BigModel console' },
  }),
  [PLAN_SETTINGS['glm-coding-plan-subscription'].key]: providerToggle(
    {
      provider: 'glm',
      label: 'Use GLM Coding Plan',
      link: { url: 'https://z.ai/subscribe', label: 'Subscribe' },
    },
    true,
  ),

  // --- Skills and tool paths ---------------------------------------------------
  [DISABLED_SKILLS_SETTING.key]: SKILLS_FORM,
  [DISABLED_SKILL_SOURCES_SETTING.key]: SKILLS_FORM,
});
