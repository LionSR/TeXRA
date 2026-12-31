/**
 * The `host` snapshot the shell reads:
 * host-provided data no surface may disagree about. A selection may differ
 * between two surfaces on one session; a catalog may not, so catalogs live
 * here and never in `Surface`. Components take it as a property; the root
 * receives it with the events frame (`sessionFrames.ts`), and the design
 * harness passes literals. A schema because it crosses the bridge.
 */
import { Schema } from 'effect';
import { PlanRouteSchema } from '@texra-ai/llm';
import {
  getBasename,
  ModelAvailabilityKindSchema,
  SUBSCRIPTION_AUTH_PROVIDERS,
} from '@texra-ai/worldline/schemas';
import { PlanUsageSchema } from '@texra-ai/worldline/schemas';
import {
  AgentModelOptionSchema,
  ModelOptionDataSchema,
  CliAgentSchema,
} from '@texra/shared/pickerOptions';

/** Open workspace folder offered as a run working directory. */
const WorkspaceRootOptionDataSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.String,
});

/**
 * One missing requirement as the host reports it: the display names of the
 * tools that would satisfy it. Any one of them does (GraphicsMagick or
 * ImageMagick), so a renderer lists them as a choice.
 */
const MissingToolSchema = Schema.Struct({
  labels: Schema.Array(Schema.String),
});
export type MissingTool = typeof MissingToolSchema.Type;

/** How a project is named in a rail row, a chip, and the hero title. */
const ProjectDisplaySchema = Schema.Struct({
  name: Schema.String,
  /** Absent while the window has no open folder. */
  root: Schema.optional(Schema.NonEmptyString),
  bot: Schema.optional(Schema.Literal(true)),
});
export type ProjectDisplay = typeof ProjectDisplaySchema.Type;

/** A project's name in every host: its folder's name, or the whole path for
 *  a root that has none (`/`). */
export function projectName(root: string): string {
  return getBasename(root) || root;
}

/** The display record of one open folder, produced by the host once so no
 *  renderer derives a name from a path; the no-folder session reads as the
 *  prompt to open one. */
export function projectDisplayOf(root: string | undefined): ProjectDisplay {
  if (root === undefined) return { name: 'No project open' };
  return { name: projectName(root), root };
}

/**
 * Where the onboarding funnel stands: the
 * state hosts push to webviews. `onboardingFunnel.ts` derives it. Until it
 * is `done` the welcome page stands in for the New-task state.
 */
const OnboardingFunnelStateSchema = Schema.Literals([
  'needs-credential',
  'setup',
  'done',
]);
export type OnboardingFunnelState = typeof OnboardingFunnelStateSchema.Type;

/**
 * One model provider on the welcome page: whether a run can use its models
 * now and through what (its own key, or the subscription that pays), as the
 * model picker judges the provider's setup model.
 */
const SetupModelSchema = Schema.Struct({
  provider: Schema.String,
  label: Schema.String,
  availability: ModelAvailabilityKindSchema,
  usageRoute: Schema.optional(PlanRouteSchema),
});
export type SetupModel = typeof SetupModelSchema.Type;

/** The agents whose session history, or list of projects, names the folders
 *  a person worked in. */
const HistorySourceSchema = Schema.Literals([
  'claude-code',
  'codex',
  'antigravity',
  'kimi-code',
  'grok',
  'opencode',
  'orca',
]);
export type HistorySource = typeof HistorySourceSchema.Type;

/** A folder found in another agent's session history or list of projects, as
 *  the project finder lists it. */
const FoundProjectSchema = Schema.Struct({
  path: Schema.NonEmptyString,
  name: Schema.String,
  sources: Schema.Array(HistorySourceSchema),
  /** 0 for a project only Orca lists, which keeps no session count. */
  sessions: Schema.Int,
  /** When its last session was, in epoch milliseconds; 0 when the history
   *  dates none. */
  lastActiveMs: Schema.Finite,
  /** Used recently, and more than once or as a project in Orca: the page
   *  checks it to begin with. */
  suggested: Schema.Boolean,
});
export type FoundProject = typeof FoundProjectSchema.Type;

/**
 * The offer to open the folders found in other agents'
 * history. The history is read only once the user asks (`idle` until then).
 */
const FoundProjectsSchema = Schema.Union([
  Schema.Struct({ status: Schema.Literals(['idle', 'reading']) }),
  Schema.Struct({
    status: Schema.Literal('read'),
    projects: Schema.Array(FoundProjectSchema),
    unavailable: Schema.Array(HistorySourceSchema),
  }),
]);

/** The models a coding agent offers. Its CLI is asked once a window shows
 *  the choice (`unread` until then), and again after a failed read. */
const AgentModelsSchema = Schema.Union([
  Schema.Struct({ status: Schema.Literal('unread') }),
  Schema.Struct({
    status: Schema.Literal('read'),
    options: Schema.Array(AgentModelOptionSchema),
  }),
  Schema.Struct({ status: Schema.Literal('failed'), reason: Schema.String }),
]);

export const HostSnapshotSchema = Schema.Struct({
  project: ProjectDisplaySchema,
  botModel: Schema.optional(Schema.NonEmptyString),
  modelOptions: Schema.Array(ModelOptionDataSchema),
  /** The quota of each subscription plan a listed model bills, for the
   *  status bar's meters; a plan nothing states the quota of is left out. */
  planUsage: Schema.Array(PlanUsageSchema),
  /** How a tool call is painted, from what the process's plugins declare
   *  (`TexraPlugin`): its icon by normalized tool name, and the tools whose
   *  output reads as a terminal session. */
  tools: Schema.Struct({
    icons: Schema.Record(Schema.String, Schema.String),
    terminalOutput: Schema.Array(Schema.String),
  }),
  /** The coding agents whose plugins are on. A launch names the agent,
   *  an existing task also names the plugin it belongs to. */
  agents: Schema.Array(
    Schema.Struct({
      /** Identifies this choice until it leaves the menu. A window can
       *  receive two offers of the same name without seeing it disappear. */
      offerId: Schema.NonEmptyString,
      plugin: Schema.String,
      name: Schema.String,
      label: Schema.String,
      defaultModel: Schema.String,
      models: AgentModelsSchema,
    }),
  ),
  workspaceRoots: Schema.Array(WorkspaceRootOptionDataSchema),
  /** Whether the host has a code editor whose open files a launch can take. */
  hasEditor: Schema.Boolean,
  /** The run or launch composer receiving dictation in this project. */
  recordingTarget: Schema.NullOr(Schema.String),
  /** The New-task state's notices, each shown while it is set. */
  banners: Schema.Struct({
    /** A credential that worked (a task has finished) stopped working;
     *  before a first task the welcome page is the prompt. */
    apiKey: Schema.Boolean,
    /** The tools TeXRA needs that this machine lacks; never empty. */
    dependency: Schema.NullOr(Schema.Array(MissingToolSchema)),
    gettingStarted: Schema.Boolean,
    /** Where this window's tasks run, when the user should be told:
     *  `offline` while the background service they run in is out of reach
     *  (it went away and the window is reaching it again, or a newer
     *  TeXRA's service refused this window), and no task starts; `local`
     *  when the window's folder runs its tasks in this process, because the
     *  service was out of reach when it opened. Null while a service
     *  window's service is reached, and for a window with no folder. */
    service: Schema.NullOr(
      Schema.Struct({
        kind: Schema.Literals(['offline', 'local']),
        reason: Schema.String,
      }),
    ),
  }),
  onboarding: OnboardingFunnelStateSchema,
  /** The welcome page's Models band, from one read of the providers. */
  setup: Schema.Struct({
    /** The providers with a credential, in the order the page lists them;
     *  one whose key could not be read is among them, saying so. */
    models: Schema.Array(SetupModelSchema),
    /** Whether a run can start on one of them: the answer `onboarding`
     *  is derived from. */
    ready: Schema.Boolean,
    /** The subscriptions with an account signed in, whether or not runs are
     *  set to use them. */
    signedIn: Schema.Array(Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS)),
  }),
  /** The coding-agent CLIs found on this machine, as Settings lists them. */
  cliAgents: Schema.Array(CliAgentSchema),
  /** The folders other agents' history names; null on a host whose window
   *  cannot open another folder. */
  foundProjects: Schema.NullOr(FoundProjectsSchema),
});
export type HostSnapshot = typeof HostSnapshotSchema.Type;

export function emptyHostSnapshot(project: ProjectDisplay): HostSnapshot {
  return {
    project,
    modelOptions: [],
    planUsage: [],
    tools: { icons: {}, terminalOutput: [] },
    agents: [],
    workspaceRoots: [],
    hasEditor: false,
    recordingTarget: null,
    banners: {
      apiKey: false,
      dependency: null,
      gettingStarted: false,
      service: null,
    },
    onboarding: 'done',
    setup: { models: [], ready: false, signedIn: [] },
    cliAgents: [],
    foundProjects: null,
  };
}
