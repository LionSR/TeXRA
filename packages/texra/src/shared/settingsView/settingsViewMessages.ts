/**
 * The settings view's wire format: the page schemas the host state is made
 * of, and `SettingsRpcs`, the procedures a host serves each open view
 * (`settingsViewBody.ts`) and the view calls (`@ui/settings/settingsHost`).
 *
 * - `state`: everything the view shows, whole, each time any of it changes.
 * - `targets`: where the host asks the open view to go.
 * - every other procedure is one command. The host shows each notice and
 *   failure in its own dialogs, whether or not the view is still open, so a
 *   command answers only that it ended and has no error of its own.
 */
import { Record, Schema, Struct } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';
import {
  SUBSCRIPTION_AUTH_PROVIDERS,
  SkillDisplayIssueSchema,
  SkillDisplayItemSchema,
  SkillNameSchema,
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
  ToolDependencyStatusSchema,
} from '@texra-ai/worldline/schemas';

import {
  LATEX_DEPENDENCIES,
  LATEX_RECOMMENDED_SETTINGS,
} from '@texra/shared/constants/latexToolchain';
import {
  CliAgentSchema,
  ModelOptionDataSchema,
} from '@texra/shared/pickerOptions';
import { SubscriptionAuthStatusSchema } from '@texra/shared/model/subscriptionAuthStatus';
import {
  KnownPlanUsageSchema,
  PlanUsageSchema,
} from '@texra-ai/worldline/schemas';
import {
  RpcClientMessageSchema,
  RpcServerMessageSchema,
} from '@texra/shared/rpcOverMessages';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { SettingsTargetSchema } from './settingsTarget';
import { ProfilePageSchema } from './profileViewMessages';
import { PluginListItemSchema } from './pluginMessages';
import { OsPlatformSchema } from '@texra/shared/osPlatform';

/** An absolute URL the host may open. */
const UrlSchema = Schema.String.check(
  Schema.makeFilter((value) => URL.canParse(value), { message: 'a URL' }),
);

/**
 * Every catalog row the view shows, by its canonical `texra.*` key and
 * checked by the row's own schema: placing a row in the settings view puts it
 * on the wire.
 */
const SettingsValuesPageSchema = Schema.Struct({
  /** Grows with each send, also one that repeats the values after a rejected
   *  write, so a number row repaints the stored value over the edit. */
  revision: Schema.Int,
  /** Whether a project folder is open. Without one, the rows written for a
   *  project (`isProjectSetting`) are shown as unavailable. */
  hasProject: Schema.Boolean,
  values: Schema.Struct(
    Object.fromEntries(
      // A present value, without the row's decoding default.
      TEXRA_SETTINGS.settingsPageRows.map((row) => [
        row.key,
        Schema.toType(row.schema),
      ]),
    ),
  ),
});

// ==================== Model selection data schema ====================

/** A Models tab row: the model's picker row as `modelOptionsFrom` resolved
 *  it, carried whole so the tab renders it as every picker does, and what
 *  the tab adds to it. */
const ModelSelectionItemSchema = Schema.Struct({
  ...ModelOptionDataSchema.fields,
  enabled: Schema.Boolean,
  /** The one enabled model, which cannot be switched off. */
  locked: Schema.Boolean,
  /** Whether this model's API pricing earns the premium warning (price-based). */
  isExpensive: Schema.Boolean,
});
export type ModelSelectionItem = typeof ModelSelectionItemSchema.Type;

/** One source's rows, in `API_KEY_PROVIDER_IDS` order. */
const ModelSelectionGroupSchema = Schema.Struct({
  provider: Schema.String,
  label: Schema.String,
  models: Schema.Array(ModelSelectionItemSchema),
});
export type ModelSelectionGroup = typeof ModelSelectionGroupSchema.Type;

/** The Models page. */
const ModelSelectionPageSchema = Schema.Struct({
  groups: Schema.Array(ModelSelectionGroupSchema),
  /** The helper select's options: the enabled models, after the helper
   *  model itself when it is not one of them (TeXRA's default helper runs
   *  whether or not it is enabled). */
  helperChoices: Schema.Array(
    Schema.Struct({ value: Schema.String, label: Schema.String }),
  ),
  helperModel: Schema.String,
});
export type ModelSelectionPage = typeof ModelSelectionPageSchema.Type;

// ============================================================
// Tool dashboard data schemas
// ============================================================

/** One setup action exposed by a tool dashboard card. */
const ToolInstallActionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('guide'),
    text: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal('url'),
    url: UrlSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('extension'),
    extensionId: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal('install'),
    command: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal('auth'),
    command: Schema.NonEmptyString,
  }),
]);
export type ToolInstallAction = typeof ToolInstallActionSchema.Type;

/** One dashboard card. */
const ToolDashboardItemSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  /** The names of the tools the card groups. */
  tools: Schema.Array(Schema.String),
  /** What a probed plugin needs and how its probe found it; null for a
   *  built-in plugin, which needs nothing outside TeXRA. */
  setup: Schema.NullOr(
    Schema.Struct({
      status: ToolDependencyStatusSchema,
      statusLabel: Schema.optional(Schema.String),
      installActions: Schema.Array(ToolInstallActionSchema),
      configNotes: Schema.optional(Schema.String),
      statusDetail: Schema.optional(Schema.String),
    }),
  ),
  /** A built-in plugin is always on; one with a toggle is on or off. */
  switch: Schema.Literals(['always-on', 'on', 'off']),
});
export type ToolDashboardItem = typeof ToolDashboardItemSchema.Type;

/**
 * One row of the Plugins page and the TUI's `/plugins`: everything that adds
 * tools or agents, built once (`@texra/controllers/settingsView/pluginRows`). A
 * TeXRA plugin carries its dashboard card, an installed Claude Code or Codex
 * plugin its listing, and an MCP server from the user's `mcp.json` its name
 * and what it runs or connects to.
 */
const PluginRowSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('texra'),
    item: ToolDashboardItemSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('installed'),
    plugin: PluginListItemSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('mcp'),
    name: Schema.NonEmptyString,
    target: Schema.NonEmptyString,
  }),
]);
export type PluginRow = typeof PluginRowSchema.Type;

/** The Plugins page's rows and what the MCP config file's
 *  invalid entries raise. */
const PluginsPageSchema = Schema.Struct({
  rows: Schema.Array(PluginRowSchema),
  mcpWarnings: Schema.Array(Schema.String),
});

/** The Skills tab's skills and their issues. */
const SkillsPageSchema = Schema.Struct({
  skills: Schema.Array(SkillDisplayItemSchema),
  issues: Schema.Array(SkillDisplayIssueSchema),
});

/** Each subscription's sign-in status, by provider. */
const SubscriptionAuthPageSchema = Schema.Record(
  Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  SubscriptionAuthStatusSchema,
);

/** Each coding plan's usage, and each signed-in account's by its provider and
 *  account key. */
const SubscriptionUsagePageSchema = Schema.Struct({
  plans: Schema.Array(PlanUsageSchema),
  accounts: Schema.Record(
    Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
    Schema.Record(Schema.String, KnownPlanUsageSchema),
  ),
});
export type SubscriptionUsagePage = typeof SubscriptionUsagePageSchema.Type;

/** The coding-agent CLIs found on this machine. */
const CliAgentsPageSchema = Schema.Array(CliAgentSchema);

// ============================================================
// LaTeX settings data schemas
// ============================================================

/** The LaTeX page's status: the local tools, and the host editor's side. */
const LatexSettingsStatusSchema = Schema.Struct({
  /** Whether LaTeX Workshop is installed and which recommended settings
   *  hold; null on a host without an editor, which shows neither. */
  editor: Schema.NullOr(
    Schema.Struct({
      latexWorkshopInstalled: Schema.Boolean,
      recommended: Schema.Record(
        Schema.Literals(Struct.keys(LATEX_RECOMMENDED_SETTINGS)),
        Schema.Boolean,
      ),
    }),
  ),
  /** Each dependency the LaTeX tab reports: whether it is installed, and
   *  where each of its tools that was found is. */
  dependencies: Schema.Record(
    Schema.Literals(Struct.keys(LATEX_DEPENDENCIES)),
    Schema.Struct({
      installed: Schema.Boolean,
      paths: Schema.Array(Schema.String),
    }),
  ),
  platform: OsPlatformSchema,
  /** Whether the platform's package manager (`PLATFORM_PACKAGE_MANAGER`),
   *  the one every install command is written for, is installed. */
  platformManagerInstalled: Schema.Boolean,
});
export type LatexSettingsStatus = typeof LatexSettingsStatusSchema.Type;

/** Shared default — used by SettingsApp and LaTeXTab before backend data arrives. */
export const DEFAULT_LATEX_SETTINGS_STATUS: LatexSettingsStatus = Object.freeze(
  {
    editor: null,
    dependencies: Object.freeze(
      Record.map(LATEX_DEPENDENCIES, () =>
        Object.freeze({ installed: false, paths: Object.freeze([]) }),
      ),
    ),
    platform: 'linux',
    platformManagerInstalled: false,
  },
);

// ============================================================
// The host state and the procedures
// ============================================================

const SettingsHostStateSchema = Schema.Struct({
  settings: SettingsValuesPageSchema,
  profile: ProfilePageSchema,
  models: ModelSelectionPageSchema,
  skills: SkillsPageSchema,
  plugins: PluginsPageSchema,
  subscriptionAuth: SubscriptionAuthPageSchema,
  subscriptionUsage: SubscriptionUsagePageSchema,
  cliAgents: CliAgentsPageSchema,
  latex: LatexSettingsStatusSchema,
}).mapFields(Struct.map(Schema.optionalKey));
/** What the host knows for the view, one field per page. A field is absent
 *  until the host has built it, which is how a page tells "not loaded" from
 *  an empty value. */
export type SettingsHostState = typeof SettingsHostStateSchema.Type;

// Generic catalog-driven setting write. This boundary accepts exactly the
// value shapes used by catalog entries; the selected entry's schema performs
// the narrower per-key validation in the backend handler.
const StateSettingValueSchema = Schema.Union([
  Schema.String,
  Schema.Number,
  Schema.Boolean,
  Schema.Array(Schema.String),
  Schema.Record(Schema.String, Schema.String),
  Schema.Null,
]);
export type StateSettingValue = typeof StateSettingValueSchema.Type;

/** The person's memory folder or this project's. The notes in it are ordinary
 *  files a person reads and edits in their own editor. */
const MemoryFolderScopeSchema = Schema.Literals(['user', 'project']);
export type MemoryFolderScope = typeof MemoryFolderScopeSchema.Type;

const ToolCommandKindSchema = Schema.Literals(['install', 'auth']);
export type ToolCommandKind = typeof ToolCommandKindSchema.Type;

/** What a person can do to an installed plugin. */
const PluginActionSchema = Schema.Literals([
  'enable',
  'disable',
  'update',
  'remove',
]);
export type PluginAction = typeof PluginActionSchema.Type;

const provider = Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS);
const subscriptionAccount = { provider, account: Schema.NonEmptyString };

export const SettingsRpcs = RpcGroup.make(
  Rpc.make('state', { success: SettingsHostStateSchema, stream: true }),
  Rpc.make('targets', { success: SettingsTargetSchema, stream: true }),

  // Provider keys: the host asks for the key itself, so none crosses here.
  Rpc.make('setProviderKey', { payload: { provider: Schema.NonEmptyString } }),
  Rpc.make('removeProviderKey', {
    payload: { provider: Schema.NonEmptyString },
  }),
  Rpc.make('openExternalUrl', { payload: { url: UrlSchema } }),
  Rpc.make('setModelEnabled', {
    payload: { modelName: Schema.NonEmptyString, enabled: Schema.Boolean },
  }),

  // Subscriptions
  Rpc.make('signInSubscription', {
    payload: {
      provider,
      /** A stored account to sign in to again; absent: add an account. */
      account: Schema.optional(Schema.NonEmptyString),
    },
  }),
  Rpc.make('signOutSubscription', { payload: subscriptionAccount }),
  Rpc.make('useSubscriptionAccount', { payload: subscriptionAccount }),
  Rpc.make('removeSubscriptionAccount', { payload: subscriptionAccount }),
  Rpc.make('setSubscriptionPreference', {
    payload: { provider, enabled: Schema.Boolean },
  }),
  Rpc.make('refreshSubscriptionUsage'),

  // Catalog rows: the row's own schema checks the value on the host.
  Rpc.make('updateStateSetting', {
    payload: { key: Schema.NonEmptyString, value: StateSettingValueSchema },
  }),
  /** One skill, or one skill source, switched on or off. The host applies it
   *  to the list it holds, so a second switch sent before the first one's
   *  state returned cannot undo it. */
  Rpc.make('setSkillEnabled', {
    payload: {
      key: Schema.Literals([
        DISABLED_SKILLS_SETTING.key,
        DISABLED_SKILL_SOURCES_SETTING.key,
      ]),
      item: Schema.NonEmptyString,
      enabled: Schema.Boolean,
    },
  }),
  Rpc.make('openMemoryFolder', {
    payload: { folder: MemoryFolderScopeSchema },
  }),

  // Plugins and tools
  Rpc.make('toggleTool', {
    payload: { toolId: Schema.NonEmptyString, enabled: Schema.Boolean },
  }),
  Rpc.make('runToolCommand', {
    payload: { toolId: Schema.NonEmptyString, kind: ToolCommandKindSchema },
  }),
  Rpc.make('recheckToolStatus'),
  Rpc.make('installExtension', {
    payload: { extensionId: Schema.NonEmptyString },
  }),
  /** Asks for a source, and installs what it names. */
  Rpc.make('installPlugin'),
  Rpc.make('changePlugin', {
    payload: { action: PluginActionSchema, name: SkillNameSchema },
  }),
  Rpc.make('openMcpConfig'),

  // LaTeX
  Rpc.make('applyLatexSettings', {
    payload: {
      field: Schema.optional(
        Schema.Literals(Struct.keys(LATEX_RECOMMENDED_SETTINGS)),
      ),
      reset: Schema.Boolean,
    },
  }),
  Rpc.make('runInstallCommand', {
    payload: { installCommand: Schema.NonEmptyString },
  }),
);

/** One message on a settings channel. `client` names the view that sent it
 *  or is answered: one that reloads on the same channel starts again under a
 *  new name, and the host drops what the old one still had in flight. */
export const SettingsClientEnvelopeSchema = Schema.Struct({
  client: Schema.NonEmptyString,
  message: RpcClientMessageSchema,
});
export type SettingsClientEnvelope = typeof SettingsClientEnvelopeSchema.Type;

/** {@link SettingsClientEnvelopeSchema}'s answer: the host's server message. */
export const SettingsServerEnvelopeSchema = Schema.Struct({
  client: Schema.NonEmptyString,
  message: RpcServerMessageSchema,
});
export type SettingsServerEnvelope = typeof SettingsServerEnvelopeSchema.Type;
