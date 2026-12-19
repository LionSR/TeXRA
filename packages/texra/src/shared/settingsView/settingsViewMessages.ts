/**
 * Schema definitions for SettingsView messages.
 *
 * Public entry point and single home for the settings-view wire format:
 * combines the profile page and plugin message schemas with the
 * settings-specific data schemas, the outbound (backend → webview) message
 * union, and the inbound (webview → backend) message union plus their
 * dispatchers.
 */
import { Record, Schema, Struct } from 'effect';
import {
  SUBSCRIPTION_AUTH_PROVIDERS,
  SkillDisplayIssueSchema,
  SkillDisplayItemSchema,
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
  ToolDependencyStatusSchema,
} from '@texra-ai/worldline/schemas';

import {
  LATEX_DEPENDENCIES,
  LATEX_RECOMMENDED_SETTINGS,
  PROBED_LATEX_TOOLS,
  type ProbedLatexTool,
} from '@texra/shared/constants/latexToolchain';
import { ModelAvailabilityFieldsSchema } from '@texra/shared/pickerOptions';
import { SubscriptionAuthStatusSchema } from '@texra/shared/model/subscriptionAuthStatus';
import { PlanUsageSchema } from '@texra/shared/model/subscriptionUsage';
import {
  SETTINGS_VIEW_COMMANDS,
  WebviewReadyMessageSchema,
} from '@texra/shared/ipc';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { SettingsTargetSchema } from './settingsTarget';
import { ProfilePageSchema } from './profileViewMessages';
import {
  PluginActionMessageSchema,
  PluginListItemSchema,
} from './pluginMessages';
import { OsPlatformSchema } from '@texra/shared/osPlatform';

/** An inbound message with only a `command` literal (no payload). */
const commandOnly = <T extends string>(command: T) =>
  Schema.Struct({ command: Schema.Literal(command) });

/** An absolute URL the host may open. */
const UrlSchema = Schema.String.check(
  Schema.makeFilter((value) => URL.canParse(value), { message: 'a URL' }),
);

/** Outbound schema to switch tabs, addressed by page or `page/section`. */
const SetTabMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.SET_TAB),
  tab: SettingsTargetSchema,
});

// ============================================================
// Catalog-derived settings snapshots
// ============================================================

/**
 * The snapshots whose whole payload is a plain list of catalog rows. They all
 * travel under the one `UPDATE_SETTINGS_SNAPSHOT` command, discriminated by
 * `snapshot`.
 *
 * A snapshot absent from this list is one whose payload is not a plain list of
 * catalog rows (`profile`, `models`); those cases still declare their own shape
 * below or in their own module.
 */
export const DERIVED_SETTINGS_SNAPSHOTS = Object.freeze([
  'agents',
  'approval',
  'git-author',
  'skills',
  'telemetry',
  'latex',
  'memory',
] as const);

/** A snapshot whose whole payload is derived from the settings catalog. */
type DerivedSettingsSnapshot = (typeof DERIVED_SETTINGS_SNAPSHOTS)[number];

/** Every settings-view snapshot: what a row's `surfaces.settingsView` names. */
export type SettingsViewSnapshot =
  | DerivedSettingsSnapshot
  | 'models'
  | 'profile';

/**
 * One snapshot's member of the outbound snapshot case: its name plus one
 * `values` object carrying every catalog row tagged for that snapshot, keyed
 * by its canonical `texra.*` key and validated by the row's own schema.
 *
 * A case reads the one declared shape instead of restating its fields, so a row added to a snapshot reaches the wire, the
 * backend read, and the webview apply step together. Keying by catalog key
 * also matches the inbound generic `UPDATE_STATE_SETTING` `{key, value}`
 * boundary, so both directions address a setting the same way.
 */
function snapshotMessage<S extends DerivedSettingsSnapshot>(snapshot: S) {
  return Schema.Struct({
    command: Schema.Literal(SETTINGS_VIEW_COMMANDS.UPDATE_SETTINGS_SNAPSHOT),
    snapshot: Schema.Literal(snapshot),
    values: Schema.Struct(
      Object.fromEntries(
        // A present value, without the row's decoding default.
        TEXRA_SETTINGS.snapshotEntries(snapshot).map((entry) => [
          entry.key,
          Schema.toType(entry.schema),
        ]),
      ),
    ),
  });
}

const [firstDerivedSnapshot, ...otherDerivedSnapshots] =
  DERIVED_SETTINGS_SNAPSHOTS;

/** Outbound: backend → frontend catalog-derived snapshot, keyed by `snapshot`. */
const UpdateSettingsSnapshotMessageSchema = Schema.Union([
  snapshotMessage(firstDerivedSnapshot),
  ...otherDerivedSnapshots.map(snapshotMessage),
]);

// ==================== Model selection data schema ====================

const { availability, usageRoute, routeLabel } =
  ModelAvailabilityFieldsSchema.fields;

const ModelSelectionItemSchema = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
  enabled: Schema.Boolean,
  /** The one enabled model, which cannot be switched off. */
  locked: Schema.Boolean,
  contextWindow: Schema.optional(Schema.String),
  cost: Schema.optional(Schema.String),
  /** Whether this model's API pricing earns the premium warning (price-based). */
  isExpensive: Schema.Boolean,
  // Resolved once by modelOptionsFrom and carried verbatim so the
  // Models tab renders availability without re-deriving it at render time.
  availability,
  usageRoute,
  routeLabel,
});
export type ModelSelectionItem = typeof ModelSelectionItemSchema.Type;

/** One source's rows, in `API_KEY_PROVIDER_IDS` order, deprecated models
 *  apart. */
const ModelSelectionGroupSchema = Schema.Struct({
  provider: Schema.String,
  label: Schema.String,
  current: Schema.Array(ModelSelectionItemSchema),
  deprecated: Schema.Array(ModelSelectionItemSchema),
});
export type ModelSelectionGroup = typeof ModelSelectionGroupSchema.Type;

/** Outbound: backend → frontend model selection data */
const ModelSelectionPageSchema = Schema.Struct({
  groups: Schema.Array(ModelSelectionGroupSchema),
  /** The helper select's options: the enabled models, after the helper
   *  model itself when it is not one of them (TeXRA's default helper runs
   *  whether or not it is enabled). */
  helperChoices: Schema.Array(
    Schema.Struct({ name: Schema.String, label: Schema.String }),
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
      authNote: Schema.optional(Schema.String),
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
 * and command.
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
    command: Schema.NonEmptyString,
  }),
]);
export type PluginRow = typeof PluginRowSchema.Type;

/** Outbound: the Plugins page's rows and what the MCP config file's
 *  invalid entries raise. */
const PluginsPageSchema = Schema.Struct({
  rows: Schema.Array(PluginRowSchema),
  mcpWarnings: Schema.Array(Schema.String),
});

/** Outbound: the Skills tab's skills and their issues. */
const SkillsPageSchema = Schema.Struct({
  skills: Schema.Array(SkillDisplayItemSchema),
  issues: Schema.Array(SkillDisplayIssueSchema),
});

/** Each subscription's sign-in status, by provider. */
const SubscriptionAuthPageSchema = Schema.Record(
  Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  SubscriptionAuthStatusSchema,
);

/** Each coding plan's usage; each entry's `plan` names its plan. */
const SubscriptionUsagePageSchema = Schema.Array(PlanUsageSchema);

/**
 * One coding-agent CLI found on this machine: a plugin that runs an external
 * agent a new task can start, whose availability probe found its CLI.
 */
const CliAgentSchema = Schema.Struct({
  /** The plugin's id, e.g. `claude-code`. */
  id: Schema.String,
  /** The plugin's name, as the Plugins page lists it. */
  name: Schema.String,
  /** Where the probe found the CLI and, when the plugin reports it, where
   *  its sign-in comes from. */
  detail: Schema.String,
  /** Whether the plugin is switched on; a task cannot run on its agent
   *  while it is off. */
  enabled: Schema.Boolean,
});
export type CliAgent = typeof CliAgentSchema.Type;

/** Outbound: the coding-agent CLIs found on this machine. */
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
  /** Whether each dependency the LaTeX tab reports is installed. */
  installed: Schema.Record(
    Schema.Literals(Struct.keys(LATEX_DEPENDENCIES)),
    Schema.Boolean,
  ),
  platform: OsPlatformSchema,
  /** Where each probed tool was found; null for one that was not. */
  paths: Schema.Record(
    Schema.Literals(PROBED_LATEX_TOOLS),
    Schema.NullOr(Schema.String),
  ),
  /** Whether the platform's package manager (`PLATFORM_PACKAGE_MANAGER`),
   *  the one every install command is written for, is installed. */
  platformManagerInstalled: Schema.Boolean,
});
export type LatexSettingsStatus = typeof LatexSettingsStatusSchema.Type;

/** The status's `paths`: `pathOf`'s answer for each probed tool. */
export function probedToolPaths(
  pathOf: (tool: ProbedLatexTool) => string | null,
): LatexSettingsStatus['paths'] {
  // cast: the entries are keyed by every probed tool, one each.
  return Object.fromEntries(
    PROBED_LATEX_TOOLS.map((tool) => [tool, pathOf(tool)]),
  ) as LatexSettingsStatus['paths'];
}

/** Shared default — used by SettingsApp and LaTeXTab before backend data arrives. */
export const DEFAULT_LATEX_SETTINGS_STATUS: LatexSettingsStatus = Object.freeze(
  {
    editor: null,
    installed: Object.freeze(Record.map(LATEX_DEPENDENCIES, () => false)),
    platform: 'linux',
    paths: Object.freeze(probedToolPaths(() => null)),
    platformManagerInstalled: false,
  },
);

// ============================================================
// Outbound messages (extension host → settings webview)
// ============================================================

/**
 * What the host knows for the view, one field per page. Each field is
 * absent until the host first sends it, which is how a page tells "not
 * loaded" from an empty value. The host sends each field as its inputs
 * change (`UPDATE_HOST_STATE`), and the view keeps the latest of each.
 */
const SettingsHostStateSchema = Schema.Struct({
  profile: ProfilePageSchema,
  models: ModelSelectionPageSchema,
  skills: SkillsPageSchema,
  plugins: PluginsPageSchema,
  subscriptionAuth: SubscriptionAuthPageSchema,
  subscriptionUsage: SubscriptionUsagePageSchema,
  cliAgents: CliAgentsPageSchema,
  latex: LatexSettingsStatusSchema,
});
export type SettingsHostState = typeof SettingsHostStateSchema.Type;
/** One page of {@link SettingsHostState}. */
export type SettingsHostPage = keyof SettingsHostState;

const UpdateHostStateMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.UPDATE_HOST_STATE),
  patch: SettingsHostStateSchema.mapFields(Struct.map(Schema.optionalKey)),
});

// ============================================================
// Outbound messages (extension host → settings webview)
// ============================================================

export const SettingsViewOutboundMessageSchema = Schema.Union([
  SetTabMessageSchema,
  UpdateHostStateMessageSchema,
  UpdateSettingsSnapshotMessageSchema,
]);

export type SettingsViewOutboundMessage =
  (typeof SettingsViewOutboundMessageSchema)['Type'];

/** Inbound message addressed to a provider by name. */
function providerCommand<T extends string>(command: T) {
  return Schema.Struct({
    command: Schema.Literal(command),
    provider: Schema.NonEmptyString,
  });
}

// Provider key inbound messages (settings-only)
const SetProviderKeyMessageSchema = providerCommand(
  SETTINGS_VIEW_COMMANDS.SET_PROVIDER_KEY,
);
const RemoveProviderKeyMessageSchema = providerCommand(
  SETTINGS_VIEW_COMMANDS.REMOVE_PROVIDER_KEY,
);
const OpenExternalUrlMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.OPEN_EXTERNAL_URL),
  url: UrlSchema,
});

// Model selection inbound messages
const SetModelEnabledMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.SET_MODEL_ENABLED),
  modelName: Schema.NonEmptyString,
  enabled: Schema.Boolean,
});

// Tool dashboard inbound messages
const InstallExtensionMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.INSTALL_EXTENSION),
  extensionId: Schema.NonEmptyString,
});
const RecheckToolStatusMessageSchema = commandOnly(
  SETTINGS_VIEW_COMMANDS.RECHECK_TOOL_STATUS,
);
const ToggleToolMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.TOGGLE_TOOL),
  toolId: Schema.NonEmptyString,
  enabled: Schema.Boolean,
});
const RunToolCommandMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.RUN_TOOL_COMMAND),
  toolId: Schema.NonEmptyString,
  kind: Schema.Literals(['install', 'auth']),
});
export type ToolCommandKind =
  (typeof RunToolCommandMessageSchema)['Type']['kind'];
// Subscription account messages, addressed by provider and account key
const SignInSubscriptionMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.SIGN_IN_SUBSCRIPTION),
  provider: Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  /** A stored account to sign in to again; absent: add an account. */
  account: Schema.optional(Schema.NonEmptyString),
});
const SignOutSubscriptionMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.SIGN_OUT_SUBSCRIPTION),
  provider: Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  account: Schema.NonEmptyString,
});
const UseSubscriptionAccountMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.USE_SUBSCRIPTION_ACCOUNT),
  provider: Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  account: Schema.NonEmptyString,
});
const RemoveSubscriptionAccountMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.REMOVE_SUBSCRIPTION_ACCOUNT),
  provider: Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  account: Schema.NonEmptyString,
});
const SetSubscriptionPreferenceMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.SET_SUBSCRIPTION_PREFERENCE),
  provider: Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  enabled: Schema.Boolean,
});
const GetSubscriptionUsageMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.GET_SUBSCRIPTION_USAGE),
});

// LaTeX settings inbound messages
const ApplyLatexSettingsMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.APPLY_LATEX_SETTINGS),
  field: Schema.optional(
    Schema.Literals(Struct.keys(LATEX_RECOMMENDED_SETTINGS)),
  ),
  reset: Schema.Boolean,
});
const RunInstallCommandMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.RUN_INSTALL_COMMAND),
  installCommand: Schema.NonEmptyString,
});

// Memory inbound message: open the person's memory folder or this
// project's. The notes in it are ordinary files a person reads and edits in
// their own editor.
const MEMORY_FOLDER_SCOPES = Object.freeze(['user', 'project'] as const);
export type MemoryFolderScope = (typeof MEMORY_FOLDER_SCOPES)[number];
const OpenMemoryFolderMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.OPEN_MEMORY_FOLDER),
  folder: Schema.Literals(MEMORY_FOLDER_SCOPES),
});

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

const UpdateStateSettingMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.UPDATE_STATE_SETTING),
  key: Schema.NonEmptyString,
  value: StateSettingValueSchema,
});

/** One skill, or one skill source, switched on or off. The host applies it
 *  to the list it holds, so a second switch sent before the first one's
 *  snapshot returned cannot undo it. */
const SetSkillEnabledMessageSchema = Schema.Struct({
  command: Schema.Literal(SETTINGS_VIEW_COMMANDS.SET_SKILL_ENABLED),
  key: Schema.Literals([
    DISABLED_SKILLS_SETTING.key,
    DISABLED_SKILL_SOURCES_SETTING.key,
  ]),
  item: Schema.NonEmptyString,
  enabled: Schema.Boolean,
});

// ============================================================
// Discriminated union of all inbound messages
// ============================================================

export const SettingsViewInboundMessageSchema = Schema.Union([
  // Lifecycle
  WebviewReadyMessageSchema,
  // Tool dashboard messages
  InstallExtensionMessageSchema,
  RecheckToolStatusMessageSchema,
  ToggleToolMessageSchema,
  RunToolCommandMessageSchema,
  ...PluginActionMessageSchema.members,
  // LaTeX settings messages
  ApplyLatexSettingsMessageSchema,
  RunInstallCommandMessageSchema,
  // Memory messages
  OpenMemoryFolderMessageSchema,
  // Profile messages
  SetProviderKeyMessageSchema,
  RemoveProviderKeyMessageSchema,
  OpenExternalUrlMessageSchema,
  // Model selection messages
  SetModelEnabledMessageSchema,
  // Subscription sign-in messages
  SignInSubscriptionMessageSchema,
  SignOutSubscriptionMessageSchema,
  UseSubscriptionAccountMessageSchema,
  RemoveSubscriptionAccountMessageSchema,
  SetSubscriptionPreferenceMessageSchema,
  GetSubscriptionUsageMessageSchema,
  // Generic catalog-driven scalar-setting write
  UpdateStateSettingMessageSchema,
  SetSkillEnabledMessageSchema,
]);

export type SettingsViewInboundMessage =
  (typeof SettingsViewInboundMessageSchema)['Type'];
