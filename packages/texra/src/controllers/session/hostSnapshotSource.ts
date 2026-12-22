/**
 * The `host` snapshot of one session:
 * what the shell renders but does not own. It rides on every frame that
 * follows a change and on every subscribe, so a surface never asks for a
 * catalog and never holds a stale one. Every producer is a read the host
 * already owns; nothing here is a fact about a run (`SessionView`) or a
 * choice of the user's (`Surface`). The model options and the onboarding funnel
 * are host-neutral. The host injects its
 * workspace-root picker and which notices it shows (a VS Code window shows
 * the lost-credential banner and offers to start a project; the desktop
 * keeps the first in Settings).
 *
 * The source holds one `SubscriptionRef` of its inputs. Each producer reads
 * and then writes its own fields, so the last write of a field wins and no
 * producer waits on another; the snapshot is the inputs mapped, so a field
 * derived from several inputs (the funnel, a banner's visibility) is never
 * stored. The model options follow the shared picker preferences. The model
 * options and credentials also follow changes announced by this process.
 * The window's requests that change what the snapshot shows are answered
 * here (`answer`), beside the inputs they change.
 */
import { join } from 'node:path';

import {
  Array as Arr,
  Effect,
  Equal,
  Option,
  Predicate,
  Semaphore,
  Sink,
  Stream,
  Struct,
  SubscriptionRef,
} from 'effect';
import {
  appSignalStream,
  modelOptionsFor,
  modelPickerChanges,
  PlanQuotas,
  subscribeAppSignal,
  subscribeModelAccessChanges,
  ToolAvailability,
  workspaceEnvironmentLayer,
} from '@texra-ai/worldline/host';
import {
  logFailure,
  AppState,
  Settings,
  ToolCatalog,
  ToolRegistry,
} from '@texra-ai/worldline/plugins';
import { providerDisplayName } from '@texra-ai/llm';
import { ensureError, Rejected } from '@texra-ai/worldline/schemas';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { isPathWithin } from '@texra-ai/worldline/node';
import {
  emptyHostSnapshot,
  projectDisplayOf,
  type HostSnapshot,
  type MissingTool,
} from '@texra/shared/session/hostSnapshot';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { TexraPlugin } from '@texra/tools/registry';
import { planUsageOf } from '@texra/controllers/modelAccess/subscriptionUsage/subscriptionUsage';
import { getFileListConfig } from '@texra/common/files/fileListingRules';
import {
  listedTargetType,
  workspaceFiles,
} from '@texra/common/files/workspaceFileListing';
import {
  readSetupModels,
  setupLaunchModelOf,
} from '@texra/model/setupCredentialAccess';
import { BOT_MODEL, modelOptionsFrom } from '@texra/model/modelOptions';
import { codingAgent } from '@texra/tools/agentCli/externalAgents';
import { missingDependencyTools } from '@texra/latex/latexToolchain';
import {
  deriveOnboardingFunnelState,
  ONBOARDING_FLAG_KEYS,
  readOnboardingFlags,
  setOnboardingDeclined,
} from '@texra/controllers/onboarding/onboardingFunnel';
import { detectedAgentClis } from '@texra/controllers/settingsView/pluginRows';
import { findAgentHistoryProjects } from '@texra/controllers/onboarding/agentHistoryProjects';
import { linkOutage, type ServiceLink } from '@texra/controllers/server/client';
import {
  hostFailed,
  type HostVerb,
} from '@texra/controllers/session/hostCallFailure';

const CHANNEL = 'Host Snapshot';

/** The plans billed by the listed models, in picker order. */
const pickerPlans = (models: HostSnapshot['modelOptions']) =>
  Arr.dedupe(
    models.flatMap(({ usageRoute }) =>
      usageRoute === undefined ? [] : [usageRoute],
    ),
  );

type DismissibleBanner = Extract<
  HostCommand,
  { kind: 'dismissBanner' }
>['banner'];

/** The window's requests the snapshot source answers: each changes what the
 *  snapshot shows. */
type SnapshotCommand =
  | Extract<
      HostCommand,
      {
        kind:
          | 'agentModels'
          | 'refreshUsage'
          | 'dismissBanner'
          | 'recheckDependencies'
          | 'openFoundProjects';
      }
    >
  | (Extract<HostCommand, { kind: 'onboarding' }> & {
      readonly action: 'findProjects';
    });

/** Where a window's runs run, decided once at open: in the service, through
 *  its link, or in this process with why when the window has a folder the
 *  service would hold (it was out of reach); null for a window with no
 *  folder, which the service never holds. */
export type RunsWhere =
  | { readonly service: ServiceLink }
  | { readonly local: string | null };

/** The window's other projects, where it holds several: open a folder as
 *  one, and show one it has open. */
export interface ProjectOpener {
  openFolders(): readonly string[];
  open(root: string): HostVerb<void>;
  show(root: string): HostVerb<void>;
}

interface HostSnapshotSourceOptions {
  /**
   * The owning session's roots, which name the project (its storage root
   * and its folder's name). Its project folder (`workspace`) is where
   * the launcher's input files are read from and whose `.env` the
   * credential check reads; `undefined` for a session with no folder open,
   * which is never a repository. Its setting slots answer the model
   * catalog's availability read (the routing switches and the two "prefer
   * my subscription" preferences), so a host with several open projects in
   * one process answers for the project this source belongs to.
   */
  roots: WorkspaceRoots;
  /** The launcher's root picker; empty where a session has exactly one. */
  workspaceRoots(): HostSnapshot['workspaceRoots'];
  /** Emits when the host's other folders change. The project root stays fixed. */
  workspaceRootsChanged: Stream.Stream<unknown>;
  /** Emits when the project's files change on disk outside TeXRA. TeXRA's
   *  own writes (`workspaceFilesWritten`) are followed by the source itself. */
  filesChanged: Stream.Stream<unknown>;
  /** Whether this host shows the setup notices: the lost-credential banner,
   *  the tools this machine lacks, and the offer to start a project (a
   *  sample, an Overleaf clone, an arXiv download) while the folder has no
   *  input files. A host with its own setup surfaces shows none of them. */
  setupNotices: boolean;
  /** The host's verbs over the window's other projects, where it has them:
   *  the welcome page then offers the folders other agents' history names. */
  projects?: ProjectOpener;
  project?: HostSnapshot['project'];
  /** Where the window's runs run, for the banner that says so when the user
   *  should be told. */
  where: RunsWhere;
  /** The composer receiving this project's current dictation. */
  recordingTarget: Stream.Stream<HostSnapshot['recordingTarget']>;
}

/** What the producers write; the snapshot is {@link snapshotOf} of it. */
interface Inputs {
  /** False until the read of every input the source starts at open has
   *  finished, so the shell never paints an empty model list. */
  readonly loaded: boolean;
  readonly agents: HostSnapshot['agents'];
  readonly botModel?: string;
  readonly modelOptions: HostSnapshot['modelOptions'];
  readonly planUsage: HostSnapshot['planUsage'];
  readonly workspaceRoots: HostSnapshot['workspaceRoots'];
  /** A file that keeps the starter out of view, relative to the project. */
  readonly inputFile: Option.Option<string>;
  readonly missingTools: readonly MissingTool[];
  readonly recordingTarget: HostSnapshot['recordingTarget'];
  readonly service: HostSnapshot['banners']['service'];
  /** A dismissal lasts the session. */
  readonly dismissed: ReadonlySet<DismissibleBanner>;
  /** The welcome page's models and whether a run can start on one of
   *  them (`ready`, whether a usable credential exists); undefined until a
   *  check answers. */
  readonly setup: HostSnapshot['setup'] | undefined;
  readonly cliAgents: HostSnapshot['cliAgents'];
  readonly foundProjects: HostSnapshot['foundProjects'];
  /** The user's onboarding flags; undefined until a read answers, which is
   *  not "never skipped, no run yet". */
  readonly flags:
    | { readonly declined: boolean; readonly firstRunDone: boolean }
    | undefined;
}

/**
 * The project's display record, the process's tool table and the model
 * options, assembled per session for the caller's scope: the scope holds the
 * followers of the onboarding flags, the model options and the credential.
 */
export const openHostSnapshotSource = Effect.fn('openHostSnapshotSource')(
  function* (options: HostSnapshotSourceOptions) {
    const { roots, where } = options;
    const root = roots.workspace;
    const appState = yield* AppState;
    const project = options.project ?? projectDisplayOf(root);
    const catalog = yield* ToolCatalog;
    const listed = (yield* ToolRegistry).entries;
    // Past calls keep their icons even when their plugins are off.
    const plugins: readonly TexraPlugin[] = [...listed.values()];
    const tools: HostSnapshot['tools'] = {
      icons: Object.fromEntries(
        plugins.flatMap((plugin) => Object.entries(plugin.icons ?? {})),
      ),
      terminalOutput: plugins.flatMap((plugin) => plugin.terminalOutput ?? []),
    };
    const inputs = yield* SubscriptionRef.make<Inputs>({
      loaded: false,
      agents: [],
      modelOptions: [],
      planUsage: [],
      workspaceRoots: options.workspaceRoots(),
      inputFile: Option.none(),
      missingTools: [],
      recordingTarget: null,
      // A folder's tasks running here, because the service was out of reach
      // at open, is said from the first snapshot on.
      service:
        'local' in where && where.local !== null
          ? { kind: 'local', reason: where.local }
          : null,
      dismissed: new Set(),
      setup: undefined,
      cliAgents: [],
      foundProjects: options.projects === undefined ? null : { status: 'idle' },
      flags: undefined,
    });
    // A choice keeps its model list across unrelated switches. Removing
    // the choice also ends the lifetime of any lookup still answering it.
    yield* Stream.runForEach(catalog.enabled, (enabled) =>
      SubscriptionRef.updateSome(inputs, (s) => {
        const agents = enabled.flatMap((plugin: TexraPlugin) =>
          Object.keys(plugin.externalAgents ?? {}).flatMap((name) => {
            const current = s.agents.find((item) => item.name === name);
            if (current) return [current];
            const agent = codingAgent(name);
            return agent && !(project.bot && agent.remote)
              ? [
                  {
                    offerId: crypto.randomUUID(),
                    plugin: plugin.id,
                    name,
                    label: plugin.dashboard?.name ?? name,
                    defaultModel: agent.defaultModel,
                  },
                ]
              : [];
          }),
        );
        return Equal.equals(s.agents, agents)
          ? Option.none()
          : Option.some({ ...s, agents });
      }),
    ).pipe(Effect.forkScoped);

    /** Write `patch` when it changes a field's value, so an unchanged write
     *  publishes nothing: a producer that reads the same list again builds
     *  a new array, which is not a change. */
    const write = (patch: Partial<Inputs>) =>
      SubscriptionRef.updateSome(inputs, (current) =>
        Object.entries(patch).some(
          // cast: `Object.entries` widens keys to string; `patch` is a
          // `Partial<Inputs>`, so each key is one of `Inputs`.
          ([key, value]) => !Equal.equals(current[key as keyof Inputs], value),
        )
          ? Option.some({ ...current, ...patch })
          : Option.none(),
      );

    // The session holds its folder's probe results; the CLIs follow them and
    // the plugin switches.
    const { results } = yield* ToolAvailability;
    yield* Stream.merge(SubscriptionRef.changes(results), catalog.enabled).pipe(
      Stream.runForEach(() =>
        SubscriptionRef.get(results).pipe(
          Effect.flatMap((held) => detectedAgentClis(held.get(root) ?? [])),
          Effect.flatMap((cliAgents) => write({ cliAgents })),
        ),
      ),
      Effect.forkScoped,
    );

    /**
     * One producer: its read, then its write. Two reads of one producer in
     * flight (a burst of file-watcher events) run in the order they were
     * asked for, so the older read never lands last; different producers
     * never wait on each other. A failed read keeps its fields' last values
     * and says why at `warn`, so a single unavailable source never blanks
     * the shell.
     */
    const producer = Effect.fnUntraced(function* <R>(
      what: string,
      load: Effect.Effect<void, Error, R>,
    ) {
      const lane = yield* Semaphore.make(1);
      // The producer is the returned effect, run once per read.
      // @effect-diagnostics-next-line returnEffectInGen:off
      return load.pipe(
        Effect.catch(
          logFailure(CHANNEL, `The host snapshot could not read ${what}`),
        ),
        lane.withPermit,
      );
    });

    // The project's `.env` over the process's: the keys a run of this
    // project would use, for its models as for its credential below. An
    // unreadable `.env` dies in its layer; here it fails the read, so the
    // producer keeps the field's last value and says why.
    const underProjectEnv = <A, E, R>(read: Effect.Effect<A, E, R>) =>
      read.pipe(
        Effect.provide(workspaceEnvironmentLayer(root)),
        Effect.catchDefect((defect) => Effect.fail(ensureError(defect))),
      );
    // The plans the listed models bill, each as the process knows its
    // quota now: an endpoint's answer (asked when the kept one has expired)
    // or the last reply's word. A plan nothing states the quota of has no
    // meter, and neither has one with no credential: it has no usage to
    // show and nothing a person fixes from the meter.
    const loadUsage = yield* producer(
      'the plan usage',
      Effect.gen(function* () {
        const { modelOptions } = yield* SubscriptionRef.get(inputs);
        const plans = pickerPlans(modelOptions);
        const quotas = yield* PlanQuotas;
        const planUsage = yield* Effect.forEach(
          plans,
          (plan) =>
            Effect.map(quotas.read(plan, roots), (quota) =>
              planUsageOf(plan, quota),
            ),
          { concurrency: 'unbounded' },
        );
        yield* write({
          planUsage: planUsage.filter(Predicate.isNotUndefined),
        });
      }).pipe(underProjectEnv),
    );
    const loadDependencies = yield* producer(
      'the missing tools',
      options.setupNotices
        ? Effect.flatMap(missingDependencyTools(), (missingTools) =>
            write({ missingTools }),
          )
        : Effect.void,
    );
    // The picker and the welcome page describe the same accounts and keys.
    const loadModels = yield* producer(
      'the models',
      Effect.gen(function* () {
        const read = yield* modelOptionsFor(roots);
        const setup = Effect.gen(function* () {
          const models = yield* readSetupModels(read);
          const launchModel = yield* setupLaunchModelOf(models);
          // A provider with no key is one of the page's ways to add a model,
          // not a row.
          const shown = models
            .filter(({ option }) => option.availability !== 'missing-key')
            .map(({ provider, option }) => ({
              provider,
              label: providerDisplayName(provider),
              availability: option.availability,
              ...(option.usageRoute !== undefined && {
                usageRoute: option.usageRoute,
              }),
            }));
          return { setup: { models: shown, ready: launchModel !== null } };
        });
        // Keep the last good value of either field if only the other read
        // succeeds. Publish both answers together when both are available.
        const [picker, providers] = yield* Effect.all(
          [
            read.enabled.pipe(
              Effect.map((options) => ({
                modelOptions: modelOptionsFrom(options),
              })),
              Effect.catch(
                logFailure(
                  CHANNEL,
                  'The host snapshot could not read the picker',
                ),
              ),
            ),
            setup.pipe(
              Effect.catch(
                logFailure(
                  CHANNEL,
                  'The host snapshot could not read the provider credentials',
                ),
              ),
            ),
          ],
          { concurrency: 'unbounded' },
        );
        yield* write({ ...picker, ...providers });
      }).pipe(underProjectEnv),
    );
    const loadFlags = yield* producer(
      'the onboarding flags',
      Effect.flatMap(readOnboardingFlags(appState), (flags) =>
        write({ flags }),
      ),
    );

    const hostBanners = Effect.all([loadModels, loadDependencies], {
      concurrency: 'unbounded',
      discard: true,
    });

    /** Run `load` after each element of `signals`, a subscription the
     *  source's scope already holds (`subscribeAppSignal`), so no signal
     *  published after the source opens is missed. Signals that arrive
     *  during a load are answered by one more load, not one each. A defect
     *  is logged and the following goes on. */
    const follow = <R>(
      signals: Stream.Stream<unknown>,
      load: Effect.Effect<void, never, R>,
    ) =>
      signals.pipe(
        Stream.buffer({ capacity: 1, strategy: 'sliding' }),
        Stream.runForEach(() =>
          load.pipe(
            Effect.catchDefect(
              logFailure(CHANNEL, 'The host snapshot could not reload'),
            ),
          ),
        ),
        Effect.forkScoped,
      );
    // Both streams emit on subscribe. Establish their baselines before the
    // initial reads so a write during a read stays on the same subscription.
    const [, flagChanges] = yield* Stream.peel(
      appState.changes(ONBOARDING_FLAG_KEYS),
      Sink.head(),
    );
    yield* follow(flagChanges, loadFlags);
    if (project.bot) {
      const loadChoice = yield* producer(
        'the Bot model',
        Effect.flatMap(Settings.stored(appState, BOT_MODEL), (botModel) =>
          write({ botModel }),
        ),
      );
      const [, changes] = yield* Stream.peel(
        appState.changes([BOT_MODEL.key]),
        Sink.head(),
      );
      yield* follow(changes, loadChoice);
      yield* loadChoice;
    }
    const [, pickerChanges] = yield* Stream.peel(
      modelPickerChanges('enabled', 'reasoning'),
      Sink.head(),
    );
    yield* follow(
      pickerChanges,
      Effect.gen(function* () {
        const before = yield* SubscriptionRef.get(inputs);
        yield* loadModels;
        const after = yield* SubscriptionRef.get(inputs);
        if (
          !Equal.equals(
            pickerPlans(before.modelOptions),
            pickerPlans(after.modelOptions),
          )
        ) {
          yield* loadUsage;
        }
      }),
    );
    yield* follow(
      yield* subscribeModelAccessChanges,
      Effect.andThen(loadModels, loadUsage),
    );
    const writtenInProject = ({
      absolutePaths,
    }: {
      readonly absolutePaths: readonly string[];
    }) =>
      root !== undefined &&
      absolutePaths.some((written) => isPathWithin(root, written));
    // Only the project starter needs to know whether any input file
    // exists. Desktop refreshes its own file tree from `filesWritten`.
    const starterRoot = options.setupNotices ? root : undefined;
    const loadFiles = starterRoot
      ? yield* producer(
          'the project files',
          Effect.gen(function* () {
            const { dismissed, inputFile } = yield* SubscriptionRef.get(inputs);
            if (dismissed.has('gettingStarted')) return;
            // A write can arrive while a delete is being processed. Check
            // the file on disk before deciding whether to search again.
            if (
              Option.isSome(inputFile) &&
              (yield* listedTargetType(join(starterRoot, inputFile.value))) ===
                'File'
            )
              return;
            const first = yield* Stream.runHead(
              workspaceFiles(starterRoot, getFileListConfig('input'), 'follow'),
            );
            yield* write({ inputFile: first });
          }),
        )
      : Effect.void;
    if (starterRoot)
      yield* follow(
        Stream.merge(
          options.filesChanged,
          Stream.filter(
            yield* subscribeAppSignal('workspaceFilesWritten'),
            writtenInProject,
          ),
        ),
        loadFiles,
      );
    // Configuring a credential clears a previous "Skip for now", so a user
    // who later loses every credential sees the picker again.
    yield* SubscriptionRef.changes(inputs).pipe(
      Stream.map((s) => s.flags?.declined === true && s.setup?.ready === true),
      Stream.changes,
      Stream.filter(Boolean),
      Stream.runForEach(() =>
        setOnboardingDeclined(appState, false).pipe(
          Effect.catch(
            logFailure(CHANNEL, 'Clearing the onboarding skip failed'),
          ),
        ),
      ),
      Effect.forkScoped,
    );
    yield* Effect.forkScoped(
      Stream.runForEach(options.recordingTarget, (recordingTarget) =>
        write({ recordingTarget }),
      ),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(options.workspaceRootsChanged, () =>
        write({ workspaceRoots: options.workspaceRoots() }),
      ),
    );
    // While a service window's link holds no service, the banner says why
    // (reaching it again, or refused by a newer TeXRA), so the view never
    // sits frozen without saying so.
    if ('service' in where) {
      yield* Effect.forkScoped(
        Stream.runForEach(linkOutage(where.service), (reason) =>
          write({
            service: reason === null ? null : { kind: 'offline', reason },
          }),
        ),
      );
    }

    /** The welcome page's band before the first check answers. */
    const uncheckedSetup = emptyHostSnapshot(project).setup;
    const snapshotOf = (s: Inputs): HostSnapshot => ({
      project,
      tools,
      agents: s.agents,
      botModel: s.botModel,
      modelOptions: s.modelOptions,
      planUsage: s.planUsage,
      workspaceRoots: s.workspaceRoots,
      recordingTarget: s.recordingTarget,
      banners: {
        // A credential that worked stopped working: raised only once a task
        // has finished; before that the welcome page is the prompt.
        apiKey:
          options.setupNotices &&
          s.setup?.ready === false &&
          s.flags?.firstRunDone === true,
        dependency:
          s.missingTools.length > 0 && !s.dismissed.has('dependency')
            ? s.missingTools
            : null,
        gettingStarted:
          options.setupNotices &&
          Option.isNone(s.inputFile) &&
          !s.dismissed.has('gettingStarted'),
        service: s.service,
      },
      // An unanswered check or flag read is not "no credential" or "not
      // done": until both answer, the funnel stays out of the way.
      onboarding:
        s.setup === undefined || s.flags === undefined
          ? 'done'
          : deriveOnboardingFunnelState({
              hasCredential: s.setup.ready,
              ...s.flags,
            }),
      setup: s.setup ?? uncheckedSetup,
      cliAgents: s.cliAgents,
      foundProjects: s.foundProjects,
    });

    // Every input is read once at open, off the opener's fiber. The usage
    // meters are optional: the snapshot is published first, and a slow
    // quota endpoint fills them in afterwards.
    yield* Effect.all([loadFiles, hostBanners, loadFlags], {
      concurrency: 'unbounded',
      discard: true,
    }).pipe(
      Effect.andThen(write({ loaded: true })),
      Effect.andThen(loadUsage),
      Effect.forkScoped,
    );

    /** The host's opener, or the rejection of a host without one. */
    const opener =
      options.projects === undefined
        ? Effect.fail(
            new Rejected({
              reason: 'Opening another project is not available in this app.',
            }),
          )
        : Effect.succeed(options.projects);

    // A refresh and an open both replace the same list. Finish one before
    // the other starts, including when a later folder fails to open.
    const projectLane = yield* Semaphore.make(1);
    const findProjects = Effect.gen(function* () {
      const projects = yield* opener;
      const { foundProjects } = yield* SubscriptionRef.get(inputs);
      yield* Effect.gen(function* () {
        yield* write({ foundProjects: { status: 'reading' } });
        const found = yield* findAgentHistoryProjects(
          projects.openFolders(),
        ).pipe(
          Effect.mapError(
            (cause) =>
              new Rejected({
                reason: `Could not search local project history. TeXRA could not locate your home folder (${cause.message}).`,
              }),
          ),
        );
        yield* write({ foundProjects: { status: 'read', ...found } });
      }).pipe(Effect.onError(() => write({ foundProjects })));
    }).pipe(projectLane.withPermit);

    /** Open the found folders among `paths`, one after another, each leaving
     *  the list as it opens: a folder that fails to open leaves the ones
     *  before it open and off the list. A path the list does not hold is not
     *  opened: the list is what the user was shown. The window shows the
     *  first folder that opened, also when a later one did not open. */
    const openFoundProjects = Effect.fnUntraced(function* (
      paths: readonly string[],
    ) {
      const projects = yield* opener;
      const { foundProjects } = yield* SubscriptionRef.get(inputs);
      if (foundProjects?.status !== 'read') return;
      const selected = new Set(paths);
      let remaining = foundProjects.projects;
      let first: string | undefined;
      const outcome = yield* Effect.exit(
        Effect.gen(function* () {
          for (const { path } of foundProjects.projects) {
            if (!selected.has(path)) continue;
            yield* projects.open(path);
            first ??= path;
            remaining = remaining.filter((found) => found.path !== path);
            yield* write({
              foundProjects: { ...foundProjects, projects: remaining },
            });
          }
        }),
      );
      if (first !== undefined) yield* projects.show(first);
      yield* outcome;
    }, projectLane.withPermit);

    return {
      /** The snapshot as the inputs change, from the first read on. */
      changes: SubscriptionRef.changes(inputs).pipe(
        Stream.filter((s) => s.loaded),
        Stream.map(snapshotOf),
      ),
      /** Whether a usable credential exists, as each check answers. */
      credentialUsable: SubscriptionRef.changes(inputs).pipe(
        Stream.map((s) => s.setup?.ready),
        Stream.filter((ready) => ready !== undefined),
        Stream.changes,
      ),
      /** Each write TeXRA made inside the project, for a host view of the
       *  project's files beside the launcher (the desktop's file tree). */
      filesWritten: appSignalStream('workspaceFilesWritten').pipe(
        Stream.filter(writtenInProject),
        Stream.as(undefined),
      ),
      /** Answer a window's request that changes what the snapshot shows. */
      answer: Effect.fnUntraced(function* (request: SnapshotCommand) {
        switch (request.kind) {
          case 'agentModels': {
            const agent = (yield* SubscriptionRef.get(inputs)).agents.find(
              ({ offerId }) => offerId === request.offerId,
            );
            const unavailable = new Rejected({
              reason:
                'This coding agent is unavailable. Check its plugin in Settings.',
            });
            if (!agent) return yield* unavailable;
            const listModels = codingAgent(agent.name)?.listModels;
            if (!listModels) return yield* unavailable;
            // A switch can reach the store before this window sees it.
            const off =
              listed.get(agent.plugin)?.toggle === undefined
                ? Effect.succeed(false)
                : catalog.disabled.pipe(
                    Effect.map((ids) => ids.has(agent.plugin)),
                    Effect.mapError((cause) =>
                      hostFailed('agentModels', cause),
                    ),
                  );
            if (yield* off) return yield* unavailable;
            const result = yield* Effect.match(listModels, {
              onSuccess: (models) => ({ models }),
              onFailure: (error) => ({ error: error.message }),
            });
            if (yield* off) return;
            const updated = {
              ...Struct.omit(agent, ['models', 'error']),
              ...result,
            };
            return yield* SubscriptionRef.updateSome(inputs, (s) =>
              s.agents.includes(agent)
                ? Option.some({
                    ...s,
                    agents: s.agents.map((item) =>
                      item === agent ? updated : item,
                    ),
                  })
                : Option.none(),
            );
          }
          case 'refreshUsage':
            // A person's refresh drops the kept quotas, so each read asks.
            if (request.force)
              yield* PlanQuotas.use((quotas) => quotas.invalidate());
            return yield* loadUsage;
          case 'dismissBanner':
            return yield* SubscriptionRef.updateSome(inputs, (s) =>
              s.dismissed.has(request.banner)
                ? Option.none()
                : Option.some({
                    ...s,
                    dismissed: new Set([...s.dismissed, request.banner]),
                  }),
            );
          case 'recheckDependencies':
            // A tool may have been installed: the missing tools are checked
            // again, with the credential.
            return yield* hostBanners;
          case 'onboarding':
            return yield* findProjects;
          case 'openFoundProjects':
            return yield* openFoundProjects(request.paths);
        }
      }),
    };
  },
);
