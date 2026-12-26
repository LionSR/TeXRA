/**
 * The step: the one boundary where a run's tools and prompt contributions
 * change, and where the change is recorded.
 *
 * Each model request opens a step, and so does a conversation's wait. It
 * applies the user's plugin switches, and the installed plugins enabled and
 * trusted from any host, to the live catalog (`ToolCatalog`), pins its
 * current generations, and resolves from them
 * the tools the run is offered (`resolveStepTools`) and the prompt
 * contribution of each plugin on that makes one, with the process and
 * session services of the plugins it pinned: the only way a tool call
 * reaches a plugin's services. The pin is held hand over hand: a
 * step's generation, and its plugins' layers, stay up until the run's next
 * step has pinned its own, so the calls a response makes run against the
 * tools its request offered, and a generation no step holds drains.
 *
 * The step renders the run's context: the sections its system text adds and
 * the agents, modules and programs it lists. The first step and the first
 * after compaction freeze the prefix. A later change goes into the history
 * as a system message. A tool's description never carries live state, so a
 * new credential or agent does not rewrite the cached tools. When the offered set,
 * the hooks or that context differ from what the run last
 * recorded, the step returns a `tools.offered` row, preceded by the
 * `context.blob` rows of the content it names that the run has not stored
 * yet and followed by that message, which the loop appends before the
 * request (or the wait's decision) through the run's one run history writer. A
 * resumed run's first step is held to what it recorded: it offers the recorded tools that are still in
 * the catalog as the same tool (the digest of its name and input schema, and
 * its plugin's id and revision), and names each one that is gone or changed.
 * A description is not part of a tool's identity: a changed one is recorded
 * as a new offered set, and a call made before it still runs. So is a
 * section whose text an update changed: nothing a request sends differs
 * from the latest record unrecorded.
 */
import {
  Context,
  Effect,
  Equivalence,
  FileSystem,
  Order,
  Record,
  Result,
  Schema,
  ScopedRef,
  Struct,
} from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import {
  MEMORY_FILE_TOOLS,
  memoryFolders,
  memorySection,
} from '@agent/memory/memoryLayout';
import {
  OWN_PROGRAMS_LISTED,
  readOwnPrograms,
} from '@agent/memory/ownPrograms';
import { subscriptionDeadline } from '@agent/runtime/modelAccess/ModelAccess';
import { pluginSections } from '@agent/prompt/PromptBuilder';
import { readDelegationTargets } from '@agent/runtime/delegation/delegationAvailability';
import { offeredPluginAgents } from '@agent/runtime/delegation/pluginAgents';
import { moduleRevision, programModule } from '@agent/runtime/programRun';
import type { ITool } from '@tools/core/ToolTypes';
import { LaunchRefused } from '@common/errors/agentErrors';
import type { PluginError } from '@common/plugins/pluginManifest';
import type { PluginPrograms } from '@common/plugins/pluginPrograms';
import type { LoadablePlugin } from '@common/plugins/pluginTrust';
import { scratchDirUnder } from '@common/storage/storageLayout';
import { withLogChannel } from '@logger/effectLog';
import type { PluginContext } from '@platform/processRuntime';
import { SessionRoots } from '@platform/workspaceRoots';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { AppState, Settings } from '@shared/config/settings';
import {
  AGENT_TOOL_NAME,
  type AgentConfig,
  type DelegationTargets,
  PROGRAM_TOOL_NAME,
  programGrants,
  programOrigin,
  runsScript,
  type OfferedTool,
  type PromptSections,
  PromptSectionsSchema,
  SCRIPT_TOOL_NAME,
  ToolsOfferedPayloadSchema,
} from '@shared/schemas';
import { requestInFlight } from '@shared/session/inFlight';
import { SessionLog } from '@shared/session/runHistory';
import type { RunState } from '@shared/session/runState';
import { mcpServerOfToolName } from '@shared/tools/toolDisplayName';
import { loadRuntimeSkillCatalog, skillsSection } from '@skills/runtimeSkills';
import type { SessionTools, ToolStep } from '@tools/sessionTools';
import { switchedOff, ToolRegistry } from '@tools/toolTable';
import { sha256 } from '@utils/core/idHash';
import { toErrorMessage } from '@utils/errors/errorMessage';

import { resolveStepTools, type StepTool } from '../agentToolResolution';
import { approvalPromptsUnavailable, hostCapabilitiesOf } from '../requests';
import { contextBlobs, systemTextAt, stored } from '../run/requestContext';
import { appendRow } from './rows';
import { stepHooks, type StepHooks } from './hooks';
import type { AgentRunShape } from '../run/AgentRun';
import {
  AGENT_SKILLS_ENABLED_SETTING,
  MEMORY_ENABLED_SETTING,
} from '@shared/state/stateSettings';

/** The skills a fresh run's user activated with its launch; a script's
 *  run, which renders no prompt, activates none. */
export const activatedSkills = (
  config: Pick<AgentConfig, 'script' | 'skills'>,
): readonly string[] => (runsScript(config) ? [] : config.skills);

/** The project's side of the tool catalog ({@link SessionTools}): its
 *  plugin layers and MCP servers, built in the session's scope and closed
 *  with it. A run holds what it declares here, and each step pins from it. */
export class ProjectTools extends Context.Service<ProjectTools, SessionTools>()(
  '@texra-ai/worldline/session/ProjectTools',
) {}

/** The tools one step offers. */
export interface StepTools {
  /** The step's one table for dispatch, in offer order. */
  readonly registry: ReadonlyMap<string, StepTool>;
  /** What the run records and what the provider receives. */
  readonly offered: readonly OfferedTool[];
  readonly sent: readonly StepTool['declaration'][];
  /** The pinned plugins' process and session services. */
  readonly services: PluginContext;
  /** The command hooks of the installed plugins it accepted, by plugin id:
   *  its calls, and the prompts and stops under it, run these. */
  readonly hooks: StepHooks;
  /** The modules its scripts may import, source by specifier. */
  readonly modules: { readonly [specifier: string]: string };
}

/** The run's current step and the tools it withheld for approval. Its pin
 *  and services live in the scope `run.steps` holds it in, closed when the
 *  next step replaces it. `holding` while only waits
 *  have opened steps in a resumed activation: its hold on the record is not
 *  spent yet. */
export interface OpenStep {
  readonly tools: StepTools;
  readonly withheld: readonly string[];
  /** The installed plugins it accepted and the plugins whose skills it
   *  draws on: what a skill the user activates meanwhile resolves against
   *  (`resolveActivations`). */
  readonly skills: {
    readonly plugins: readonly LoadablePlugin[];
    readonly contributors: ReadonlySet<string>;
  };
  /** The recorded skills it left out: named at the step that first does. */
  readonly notOffered: readonly string[];
  readonly holding: boolean;
  /** What opening it raised, reported once it replaced the previous step. */
  readonly warnings: readonly string[];
  /** The agents this step offered, kept through dispatch even if a model
   *  switch clears the next request's context. Absent without `subagent`. */
  readonly agents: DelegationTargets['agents'] | undefined;
  /** The modules and programs its tool descriptions list. */
  readonly script: PromptSections['script'];
  /** The skills its system text lists, by name. */
  readonly listed: readonly string[];
  /** What its system text adds to the run's own, by name and in the order the
   *  model reads it. Rendered when a request needs the text: a step opened
   *  only to dispatch calls renders none of it. */
  readonly sections: Effect.Effect<
    PromptSections['sections'],
    PluginError,
    FileSystem.FileSystem
  >;
}

// Compare the whole offer, including the displayed declaration. A change
// to its wording leaves the tool's identity alone but needs a new record.
const equalTools = Schema.toEquivalence(ToolsOfferedPayloadSchema.fields.tools);
const equalNames = Equivalence.Array(Equivalence.String);
const RecordedDescription = Schema.Struct({ description: Schema.String });

/** What a program's origin grants its step: a listed program's tools are
 *  fixed; anyone else's, a program read from a file among them, follow the
 *  switches read live. */
const switchesOf = (
  config: Pick<AgentConfig, 'script'>,
  table: ToolRegistry['Service'],
  state: AppState['Service'],
) =>
  programGrants(config).appAuthored
    ? Effect.succeed(new Set<string>())
    : switchedOff(table, state);

const NO_PROGRAMS: PluginPrograms = { loaded: [], refused: [] };

/** The programs the project's agent wrote for itself, as their files read
 *  now: a file written during one step is a program at the next. The run
 *  of a program a plugin ships loads none: what it imports would run under
 *  the approval its launch gave it, which the agent's own text never gets.
 *  It can still start one, as a run of its own. */
const ownProgramsOf = (
  config: Pick<AgentConfig, 'script'>,
  roots: Pick<WorkspaceRoots, 'storage'>,
) =>
  programGrants(config).startsApproved
    ? Effect.succeed(NO_PROGRAMS)
    : readOwnPrograms(roots.storage);

/** The modules a step's scripts may import, source by specifier: the
 *  pinned plugins' and the agent's own programs. */
const scriptModules = (
  modules: ToolStep['modules'],
  own: PluginPrograms,
): { readonly [specifier: string]: string } => ({
  ...Record.map(modules, ({ source }) => source),
  ...Object.fromEntries(own.loaded.map(({ name, source }) => [name, source])),
});

/**
 * The revision a program's child would run now: the digest of every
 * module it could import, read as its step reads them. The child is
 * held to it, so a call that reuses the result compares the code that
 * ran with the code a new child would run.
 */
export const programRevision = Effect.fn('Step.programRevision')(function* (
  script: Extract<AgentConfig['script'], { kind: 'program' }>,
  offered: OpenStep['script'],
) {
  const config = { script };
  const roots = yield* SessionRoots;
  const pinned = yield* (yield* ProjectTools).pin(
    switchesOf(config, yield* ToolRegistry, yield* AppState),
  );
  // Check the supplier on the same read as the child's code. The child
  // has its own grants, so its full module set can differ from the parent's.
  if (programOrigin(script.name) === 'installed') {
    const expected = offered?.revisions?.[script.name];
    if (
      expected === undefined ||
      pinned.modules[script.name]?.revision !== expected
    )
      return yield* new LaunchRefused({
        message: `Program '${script.name}' changed since this step offered it. Try again on the next step.`,
      });
  }
  return moduleRevision(
    scriptModules(pinned.modules, yield* ownProgramsOf(config, roots)),
  );
}, Effect.scoped);

/**
 * Open the run's next step: read the switches and pin the tools they give
 * in the session's catalog (`SessionTools.pin`), release the previous
 * step's pin, and resolve what it offers.
 * `recorded` holds a resumed activation's first step to it;
 * `holding` says the hold outlives this step (a wait's). Its
 * activated skills are the recorded ones, or until the opening commits,
 * the opening's. A change to what it offers is reported here, where
 * {@link stepFor} records it.
 */
const openStep = Effect.fn('Step.open')(function* (
  run: AgentRunShape,
  state: RunState,
  recorded: readonly OfferedTool[] | null,
  holding: boolean,
) {
  const roots = yield* SessionRoots;
  const previous = yield* ScopedRef.get(run.steps);
  // The ref acquires the step in a scope of its own and closes the previous
  // step's once this one is open; a failed open leaves the previous step in
  // place. The ref masks its acquisition, so a stop must still cut an open
  // in progress (a plugin's start).
  const acquire = Effect.gen(function* () {
    const scope = yield* Effect.scope;
    // The runs a program a plugin ships starts, listed or installed, stand
    // approved by its launch.
    const grants = programGrants(run.config);
    const pinned = yield* (yield* ProjectTools).pin(
      switchesOf(run.config, yield* ToolRegistry, yield* AppState),
      run.toolInputs.held,
    );
    const promptsUnavailable = yield* approvalPromptsUnavailable(run);
    const resolved = yield* resolveStepTools(
      pinned.entries,
      {
        ...run.toolInputs,
        hostCapabilities: yield* hostCapabilitiesOf(pinned, scope),
        // A program a plugin ships is offered the tools that ask for
        // approval, where no prompt can show too: its delegations stand
        // approved by its launch, and any other call is still decided by the
        // approval policy when made. One the agent wrote for itself is
        // offered what the agent would be.
        approvalPromptsUnavailable:
          !grants.startsApproved && promptsUnavailable,
      },
      recorded,
    );
    const { registry } = resolved;
    // A step that offers neither `script` nor `program` can import or start
    // none of the agent's own programs, so it reads none and does not wait
    // on the directory listing.
    const scripts = registry.has(SCRIPT_TOOL_NAME);
    const programs = registry.has(PROGRAM_TOOL_NAME);
    const own =
      scripts || programs
        ? yield* ownProgramsOf(run.config, roots)
        : NO_PROGRAMS;
    // A plugin whose dependency is missing gives the step no program and no
    // prompt section, as it gives it no tool.
    const available = pinned.plugins.filter(
      ({ id }) => !resolved.unavailable.has(id),
    );
    const installed = [...pinned.installed.values()];
    let pluginModules = pinned.modules;
    let pluginPrograms = programs
      ? [
          ...[...(yield* ToolRegistry).programs].flatMap(
            ([name, { plugin, ...program }]) =>
              available.some(({ id }) => id === plugin)
                ? [{ ...program, name }]
                : [],
          ),
          ...installed.flatMap(({ plugin }) => plugin.programs.loaded),
        ]
      : [];
    // On restart a response still belongs to the request that made it.
    // A new name or revision can join the next request only.
    let agents: OpenStep['agents'];
    if (requestInFlight(state)) {
      const context =
        state.offeredContext === null
          ? undefined
          : stored(state, state.offeredContext, PromptSectionsSchema);
      agents = context?.delegation?.agents;
      const shown = context?.script;
      const matches = (specifier: string) => {
        const revision = shown?.revisions?.[specifier];
        return (
          revision !== undefined &&
          pinned.modules[specifier]?.revision === revision
        );
      };
      pluginModules = Struct.pick(
        pinned.modules,
        (shown?.modules ?? []).filter(matches),
      );
      const names = new Set(shown?.programs.map(({ name }) => name));
      pluginPrograms = pluginPrograms.filter(
        ({ name }) => names.has(name) && matches(programModule(name)),
      );
    } else if (registry.has(AGENT_TOOL_NAME)) {
      agents = yield* offeredPluginAgents(installed);
    }
    // A program-only step needs the launch revisions but offers no imports.
    if (!scripts)
      pluginModules = Struct.pick(
        pinned.modules,
        pluginPrograms.map(({ name }) => programModule(name)),
      );
    const modules = scripts ? scriptModules(pluginModules, own) : {};
    // The listing names at most OWN_PROGRAMS_LISTED of the agent's own.
    const listedModules: string[] = [];
    let ownModules = 0;
    for (const name of Object.keys(modules)) {
      if (programOrigin(name) === 'own') {
        if (ownModules === OWN_PROGRAMS_LISTED) continue;
        ownModules++;
      }
      listedModules.push(name);
    }
    const script = {
      modules: listedModules,
      revisions: Record.map(pluginModules, ({ revision }) => revision),
      programs: programs
        ? [...pluginPrograms, ...own.loaded.slice(0, OWN_PROGRAMS_LISTED)].map(
            ({ name, description }) => ({ name, description }),
          )
        : [],
    };
    const render = (describe: NonNullable<ITool['describe']>) => {
      const names = new Set(
        run.toolInputs.tools.filter(
          (name) => mcpServerOfToolName(name) === undefined,
        ),
      );
      return describe(
        [...registry.values()].flatMap(
          ({ tool: { definition, scriptGlobal, lane } }) =>
            names.has(definition.name) && definition.name !== SCRIPT_TOOL_NAME
              ? [{ definition, scriptGlobal, lane }]
              : [],
        ),
        script.modules,
        script.programs,
        [...registry.keys()],
      );
    };
    const previousTools =
      state.offeredContext === null ? null : state.offeredTools;
    const offered: OfferedTool[] = [];
    const sent: StepTool['declaration'][] = [];
    for (const [name, entry] of registry) {
      let { offer, declaration } = entry;
      if (entry.offer.sent && entry.tool.describe !== undefined) {
        const previous = previousTools?.find((tool) => tool.name === name);
        const description = previous
          ? stored(state, previous.shown, RecordedDescription).description
          : render(entry.tool.describe);
        declaration = { ...declaration, description };
        offer = { ...offer, shown: sha256(declaration) };
        registry.set(name, {
          tool: entry.tool,
          declaration,
          offer,
        });
      }
      offered.push(offer);
      if (offer.sent) sent.push(declaration);
    }
    // A program or background script runs its handed-down call without
    // rendering a model prompt.
    const contributing =
      run.script === null
        ? available.filter(({ prompt }) => prompt !== undefined)
        : [];
    // Hold listed plugins' services for their tools and prompt sections.
    // The catalog already holds native plugins' layers for this step.
    const used = new Set([
      ...offered.map(({ plugin }) => plugin),
      ...contributing.map(({ id }) => id),
    ]);
    const services = yield* pinned.services(used);
    // The skills: the built-in plugins on and the installed ones the step
    // accepted contribute, as it accepted them, so a plugin enabled or
    // updated since reaches this step's text. A step held to the record
    // lists what the record lists, whatever the toggle says now, as its
    // tools are; otherwise the settings toggle turns the listing off. A
    // skill the user activated is resolved either way.
    const contributors = new Set([
      ...pinned.plugins.map(({ id }) => id),
      ...pinned.installed.keys(),
    ]);
    const skills = { plugins: installed, contributors };
    const names =
      state.at === null
        ? activatedSkills(run.config)
        : (state.input.activated ?? []);
    const recordedSkills = recorded === null ? null : state.offeredSkills;
    const listing =
      recordedSkills === null
        ? Settings.get(roots.config, AGENT_SKILLS_ENABLED_SETTING)
        : recordedSkills.length > 0;
    const catalog =
      listing || names.length > 0
        ? yield* loadRuntimeSkillCatalog({
            roots,
            skills,
            named: [...names, ...(recordedSkills ?? [])],
          })
        : { catalog: [], named: [], issues: [] };
    const byName = new Map(catalog.named.map((entry) => [entry.name, entry]));
    // A recorded skill that disappeared is reported once, like a missing tool.
    const notOffered = new Set<string>();
    const listedSkills = (recordedNames: readonly string[]) =>
      recordedNames.flatMap((name) => {
        const entry = byName.get(name);
        if (entry === undefined) notOffered.add(name);
        return entry ?? [];
      });
    const listed = !listing
      ? []
      : recordedSkills === null
        ? catalog.catalog
        : listedSkills(recordedSkills);
    // An activated skill this step cannot find is reported as the listed
    // ones are.
    for (const name of names) if (!byName.has(name)) notOffered.add(name);
    const hooks = stepHooks(run, pinned.installed);
    // Memory: its file tools read and write the folders, and their indexes
    // are in its system text as they read now, so a note one step writes is
    // listed to the next. A run that takes no injected tool (a program, a
    // text-only run) has none, and neither has a step with nothing to read a
    // note with.
    const remembers =
      run.toolInputs.injectTools &&
      MEMORY_FILE_TOOLS.some((name) => registry.has(name)) &&
      Settings.get(roots.config, MEMORY_ENABLED_SETTING);
    // Made here, so the directory the system text names is there for every
    // tool, a command's `cd` included. There is none for a run that renders
    // no prompt, a step that offers no tool that makes a file, a session kept
    // in memory, or commands that run on another machine, which has no such
    // directory. One that cannot be made is not named.
    const scratchDir = scratchDirUnder(roots.storage, run.runId);
    const scratch =
      run.script === null &&
      (registry.has('bash') || registry.has('write_file')) &&
      roots.machine === undefined &&
      (yield* SessionLog).persistent
        ? yield* (yield* FileSystem.FileSystem)
            .makeDirectory(scratchDir, { recursive: true })
            .pipe(Effect.as(scratchDir), Effect.result)
        : Result.succeed(null);
    return {
      tools: {
        registry,
        offered,
        sent,
        services,
        hooks,
        modules,
      },
      warnings: [
        ...pinned.warnings,
        ...own.refused,
        ...resolved.warnings,
        ...(Result.isFailure(scratch)
          ? [
              `This run has no scratch directory: ${toErrorMessage(scratch.failure)}`,
            ]
          : []),
        ...catalog.issues.map(
          ({ severity, message, path }) =>
            `Skill import ${severity}: ${message}${path ? ` (${path})` : ''}`,
        ),
      ],
      withheld: resolved.withheldForApproval,
      skills,
      agents,
      script: scripts || programs ? script : undefined,
      listed: listed.map(({ name }) => name),
      sections: Effect.gen(function* () {
        const directory = Result.getOrNull(scratch);
        return {
          ...(listed.length > 0 && { skills: skillsSection(listed) }),
          ...(remembers && {
            memory: yield* memorySection(memoryFolders(roots)),
          }),
          ...(directory !== null && {
            scratch: `<scratch_directory path="${directory}">
A directory of your own, outside the project, for files that are steps toward a result: one-off scripts, intermediate data, logs, test builds, a copy of the project to try something in. Put them there by absolute path, not in the project or the system's temporary directory. Give each piece of work a subdirectory with a short descriptive name. The directory is deleted with this conversation, so put what the user asked for or should keep in the project. Every agent has its own: give another agent the absolute path of a file it needs.
</scratch_directory>`,
          }),
          ...(yield* pluginSections(
            contributing.toSorted(Order.mapInput(Order.String, ({ id }) => id)),
            { offered: [...registry.keys()], config: roots.config },
          )),
        };
      }),
      notOffered: [...notOffered],
      holding,
    } satisfies OpenStep;
  });
  yield* ScopedRef.set(run.steps, Effect.interruptible(acquire));
  // The run's loop is the only writer of its step, so the step read back is
  // the one just opened.
  const step = yield* ScopedRef.get(run.steps);
  if (step === null) return yield* Effect.die('the step just opened is gone');
  const { listed: skills, tools } = step;
  const toolsChanged =
    state.offeredTools === null ||
    !equalTools(state.offeredTools, tools.offered);
  const skillsChanged = !equalNames(skills, state.offeredSkills);
  // What is withheld can change while the offered set does not (a plugin
  // switched on whose tools all need approval): reported on its own.
  const withheldChanged =
    step.withheld.length > 0 &&
    !equalNames(step.withheld, previous?.withheld ?? []);
  // Every warning where the offer changed; otherwise only those the last
  // step did not give (a plugin enabled that does not load changes no
  // offer, and says why once).
  const warnings =
    toolsChanged || skillsChanged
      ? [...step.warnings]
      : step.warnings.filter(
          (warning) => previous?.warnings.includes(warning) !== true,
        );
  if (withheldChanged) {
    warnings.push(
      `Not offering ${step.withheld.join(', ')}: these tools need approval, and this run can neither show an approval prompt nor auto-approve under its approval policy. Use the yolo approval policy to allow them.`,
    );
  }
  // A skill is named once, at the first step that no longer offers it.
  for (const name of step.notOffered) {
    if (previous?.notOffered.includes(name) === true) continue;
    warnings.push(
      `Skill "${name}" was offered to this run but is no longer available; the run continues without it.`,
    );
  }
  // Reported where the change is recorded, not at every step.
  for (const message of warnings) {
    yield* Effect.logWarning(message).pipe(withLogChannel('Step'));
    yield* run.logger.warn(message);
  }
  return { step, changed: toolsChanged || skillsChanged };
});

/**
 * The tools a dispatch runs its calls against: the step that offered them;
 * for a pending response or an accepted operation on resume, a step
 * pinned to the recorded tools without publishing a new offer. Its hooks
 * are the ones installed now. A call to a tool whose identity changed or
 * that left since it was offered is stale:
 * its result is `tool_unavailable`, like a name the run was never offered,
 * and the step names the tool.
 */
export const dispatchTools = Effect.fn('Step.dispatch')(function* (
  run: AgentRunShape,
  state: RunState,
) {
  const open = yield* ScopedRef.get(run.steps);
  if (open !== null) return open.tools;
  const { step } = yield* openStep(run, state, state.offeredTools, false);
  return step.tools;
});

/**
 * The step a request, or a wait (`waits`), opens: its tools, its system
 * text, and the rows that record its offered set when it differs from
 * `state`'s, which the loop appends before the request (or the wait's
 * decision). A wait's step is recorded like a request's, so a waiting run
 * holds only what its plugins offer now. The first request a resumed
 * activation opens is held to the record, and so is every wait before it,
 * which leaves the hold unspent. Its base text is the recorded one, or
 * until the opening commits, what `opening` renders from the tools the step
 * offers.
 */
export const stepFor = Effect.fn('Step.for')(function* <E = never>(
  run: AgentRunShape,
  state: RunState,
  waits: boolean,
  opening?: (
    offered: readonly string[],
  ) => Effect.Effect<string, E, FileSystem.FileSystem | ChildProcessSpawner>,
) {
  const open = yield* ScopedRef.get(run.steps);
  const held = open === null || open.holding;
  const { step, ...opened } = yield* openStep(
    run,
    state,
    held ? state.offeredTools : null,
    held && waits,
  );
  const { tools } = step;
  const roots = yield* SessionRoots;
  const delegation = yield* readDelegationTargets(step.agents, roots.config);
  const offered = [...tools.registry.keys()];
  const sections = yield* step.sections;
  const deadline = subscriptionDeadline(
    yield* ScopedRef.get(run.model),
    state.turnStartedAt,
  );
  const context = {
    tools: offered,
    sections: {
      ...sections,
      ...(deadline !== undefined && {
        'persistent mode':
          'Work through the requested task and verify the result. If one approach fails, try another within the authorized scope. Respect approvals, user time limits and stop requests. Give brief progress updates during long work. Finish as soon as the goal is met or further progress needs the user. The turn deadline is an upper bound. Do not wait or invent extra work to fill it.',
      }),
    },
    ...(step.script && { script: step.script }),
    ...(delegation && { delegation }),
  };
  const base =
    state.offeredContext !== null
      ? undefined
      : state.input.system !== undefined
        ? stored(state, state.input.system, Schema.String)
        : opening === undefined
          ? undefined
          : yield* opening(offered);
  const { contextDigest, system, update } = systemTextAt(state, base, context);
  const { rows, include, record } = contextBlobs(run.runId, state);
  const changed = opened.changed || state.offeredContext !== contextDigest;
  const baseDigest =
    state.input.system ?? (base === undefined ? undefined : record(base));
  if (changed) {
    include(contextDigest, () => context);
    for (const { offer, declaration } of tools.registry.values())
      include(offer.shown, () => declaration);
    const systemDigest =
      state.offeredSystem ?? (system === undefined ? null : record(system));
    rows.push({
      type: 'tools.offered',
      aggregateId: run.runId,
      payload: {
        tools: tools.offered,
        skills: step.listed,
        system: systemDigest,
        context: contextDigest,
      },
    });
    if (update !== '')
      rows.push(appendRow(run.runId, [{ role: 'system', text: update }]));
  }
  return { tools, baseDigest, system, deadline, rows };
});

/** What `run`'s current step offers: the tools a background script it
 *  launches now declares. */
export const offeredBy = (run: Pick<AgentRunShape, 'steps'>) =>
  Effect.map(ScopedRef.get(run.steps), (open) => open?.tools.offered ?? []);

/**
 * The skills of `names` a user just activated that `run`'s current step
 * resolves: discovered by the same catalog read as its own, over the
 * plugins it accepted, and shipped by a core source or a plugin it draws
 * on. Before any step opens they are kept as named, and the first step
 * resolves them.
 */
export const resolveActivations = Effect.fn('Step.resolveActivations')(
  function* (run: AgentRunShape, names: readonly string[]) {
    const open = yield* ScopedRef.get(run.steps);
    if (open === null || names.length === 0) return [...names];
    const roots = yield* SessionRoots;
    const { named } = yield* loadRuntimeSkillCatalog({
      roots,
      skills: open.skills,
      named: names,
    });
    const resolved = new Set(named.map(({ name }) => name));
    return names.filter((name) => resolved.has(name));
  },
);
