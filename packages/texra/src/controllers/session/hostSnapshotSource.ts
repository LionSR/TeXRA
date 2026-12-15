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
import {
  Array as Arr,
  Effect,
  Equal,
  Option,
  Predicate,
  Semaphore,
  Sink,
  Stream,
  SubscriptionRef,
} from 'effect';
import {
  appSignalStream,
  modelPickerChanges,
  PlanQuotas,
  subscribeAppSignal,
  subscribeModelAccessChanges,
  workspaceEnvironmentLayer,
} from '@texra-ai/worldline/host';
import {
  logFailure,
  AppState,
  ToolRegistry,
} from '@texra-ai/worldline/plugins';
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
import { listWorkspaceFiles } from '@texra/common/files/workspaceFileListing';
import { getProviderDisplayName } from '@texra/model/providerPresentation';
import {
  readSetupModels,
  setupLaunchModelOf,
} from '@texra/model/setupCredentialAccess';
import { loadModelOptions } from '@texra/model/modelOptions';
import { EXTERNAL_AGENT_MODELS } from '@texra/tools/agentCli/externalAgents';
import { missingDependencyTools } from '@texra/latex/latexToolchain';
import {
  deriveOnboardingFunnelState,
  ONBOARDING_FLAG_KEYS,
  readOnboardingFlags,
  setOnboardingDeclined,
} from '@texra/controllers/onboarding/onboardingFunnel';
import { findAgentHistoryProjects } from '@texra/controllers/onboarding/agentHistoryProjects';
import { linkOutage, type ServiceLink } from '@texra/controllers/server/client';
import type { HostVerb } from '@texra/controllers/session/hostCallFailure';
import { HISTORY_SOURCES } from '@ui/copy/onboarding';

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
  | {
      readonly service: ServiceLink;
      readonly observed: Stream.Stream<HostSnapshot['observed']>;
    }
  | { readonly local: string | null };

/** The window's other projects, where it holds several: open a folder as
 *  one, and show one it has open. */
export interface ProjectOpener {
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
  /** Emits when the host's folders change; each change reads them and the
   *  project's files again. */
  workspaceRootsChanged: Stream.Stream<unknown>;
  /** Emits when the project's files change on disk outside TeXRA. TeXRA's
   *  own writes (`workspaceFilesWritten`) are followed by the source itself. */
  filesChanged: Stream.Stream<unknown>;
  /** Whether this host shows the setup notices: the lost-credential banner,
   *  the tools this machine lacks, and the offer to start a project (a
   *  sample, an Overleaf clone, an arXiv download) while the folder has no
   *  LaTeX files. A host with its own setup surfaces shows none of them. */
  setupNotices: boolean;
  /** The host's verbs over the window's other projects, where it has them:
   *  the welcome page then offers the folders other agents' history names. */
  projects?: ProjectOpener;
  /** Where the window's runs run, for the banner that says so when the user
   *  should be told. */
  where: RunsWhere;
  /** The one recorder per process, as it starts and stops. */
  recording: Stream.Stream<HostSnapshot['recording']>;
}

/** What the producers write; the snapshot is {@link snapshotOf} of it. */
interface Inputs {
  /** False until the read of every input the source starts at open has
   *  finished, so the shell never paints an empty model list. */
  readonly loaded: boolean;
  readonly modelOptions: HostSnapshot['modelOptions'];
  readonly planUsage: HostSnapshot['planUsage'];
  readonly observed: HostSnapshot['observed'];
  readonly workspaceRoots: HostSnapshot['workspaceRoots'];
  /** The project starter is offered when no file can be used as input. */
  readonly hasInputFiles: boolean;
  readonly missingTools: readonly MissingTool[];
  readonly recording: HostSnapshot['recording'];
  readonly service: HostSnapshot['banners']['service'];
  /** A dismissal lasts the session. */
  readonly dismissed: ReadonlySet<DismissibleBanner>;
  /** The welcome page's models and whether a run can start on one of
   *  them (`ready`, whether a usable credential exists); undefined until a
   *  check answers. */
  readonly setup: HostSnapshot['setup'] | undefined;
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
    const project = projectDisplayOf(roots.storage, root);
    // How a tool call is painted, from what the process's plugins declare.
    // cast: the table holds TeXRA's list as listed, each entry a `TexraPlugin`.
    const plugins = [
      ...(yield* ToolRegistry).entries.values(),
    ] as readonly TexraPlugin[];
    const tools: HostSnapshot['tools'] = {
      icons: Object.fromEntries(
        plugins.flatMap((plugin) => Object.entries(plugin.icons ?? {})),
      ),
      terminalOutput: plugins.flatMap((plugin) => plugin.terminalOutput ?? []),
    };
    // Only the agents a launch can start: the ones with a default model.
    const agents = plugins.flatMap((plugin) =>
      Object.keys(plugin.externalAgents ?? {})
        .filter((name) => Object.hasOwn(EXTERNAL_AGENT_MODELS, name))
        .map((name) => ({ name, label: plugin.dashboard?.name ?? name })),
    );
    const inputs = yield* SubscriptionRef.make<Inputs>({
      loaded: false,
      modelOptions: [],
      planUsage: [],
      observed: [],
      workspaceRoots: options.workspaceRoots(),
      hasInputFiles: false,
      missingTools: [],
      recording: null,
      // A folder's tasks running here, because the service was out of reach
      // at open, is said from the first snapshot on.
      service:
        'local' in where && where.local !== null
          ? { kind: 'local', reason: where.local }
          : null,
      dismissed: new Set(),
      setup: undefined,
      foundProjects: options.projects === undefined ? null : { status: 'idle' },
      flags: undefined,
    });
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
    const loadModels = yield* producer(
      'the models',
      Effect.flatMap(loadModelOptions(roots), (modelOptions) =>
        write({ modelOptions }),
      ).pipe(underProjectEnv),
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
    // One read answers both: whether any provider's setup model can run,
    // and which providers' can, so the welcome page never lists a provider
    // as ready while the funnel says no model is.
    const loadCredential = yield* producer(
      'the provider credentials',
      Effect.gen(function* () {
        const models = yield* readSetupModels(roots);
        const launchModel = yield* setupLaunchModelOf(models);
        // A provider with no key is one of the page's ways to add a model,
        // not a row.
        const shown = yield* Effect.forEach(
          models.filter(({ option }) => option.availability !== 'missing-key'),
          ({ provider, option }) =>
            Effect.map(getProviderDisplayName(roots, provider), (label) => ({
              provider,
              label,
              availability: option.availability,
              ...(option.usageRoute !== undefined && {
                usageRoute: option.usageRoute,
              }),
            })),
        );
        yield* write({
          setup: {
            models: shown,
            ready: launchModel !== null,
            chatGptSignIn: !models.some(
              ({ option }) => option.usageRoute === 'chatgpt-subscription',
            ),
          },
        });
      }).pipe(underProjectEnv),
    );
    const loadFlags = yield* producer(
      'the onboarding flags',
      Effect.flatMap(readOnboardingFlags(appState), (flags) =>
        write({ flags }),
      ),
    );

    const findProjectsLane = yield* Semaphore.make(1);

    const hostBanners = Effect.all([loadCredential, loadDependencies], {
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
    const [, pickerChanges] = yield* Stream.peel(
      modelPickerChanges('enabled-and-reasoning'),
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
      Effect.andThen(loadCredential, loadModels).pipe(
        Effect.andThen(loadUsage),
      ),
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
          Effect.flatMap(
            listWorkspaceFiles({
              root: starterRoot,
              configs: [getFileListConfig('input')],
              links: 'follow',
            }),
            ([inputs]) => write({ hasInputFiles: inputs.files.length > 0 }),
          ),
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
      Stream.runForEach(options.recording, (recording) => write({ recording })),
    );
    yield* Effect.forkScoped(
      Stream.runForEach(options.workspaceRootsChanged, () =>
        Effect.suspend(() =>
          write({ workspaceRoots: options.workspaceRoots() }),
        ).pipe(Effect.andThen(loadFiles)),
      ),
    );
    // While a service window's link holds no service, the banner says why
    // (reaching it again, or refused by a newer TeXRA), so the view never
    // sits frozen without saying so.
    if ('service' in where) {
      yield* Effect.forkScoped(
        Stream.runForEach(where.observed, (observed) => write({ observed })),
      );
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
      agents,
      modelOptions: s.modelOptions,
      planUsage: s.planUsage,
      observed: s.observed,
      workspaceRoots: s.workspaceRoots,
      recording: s.recording,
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
          !s.hasInputFiles &&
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
      foundProjects: s.foundProjects,
    });

    // Every input is read once at open, off the opener's fiber. The usage
    // meters are optional: the snapshot is published first, and a slow
    // quota endpoint fills them in afterwards.
    yield* Effect.all([loadModels, loadFiles, hostBanners, loadFlags], {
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

    /** Read Claude Code's and Codex's session history for the folders worked
     *  in, on the user's ask, where the host can open what is found. A read
     *  that fails leaves the offer as it was. One read at a time: a second
     *  ask waits for the first, so the offer a failed read puts back is never
     *  another read's `reading`. */
    const findProjects = Effect.gen(function* () {
      yield* opener;
      yield* Effect.gen(function* () {
        const before = (yield* SubscriptionRef.get(inputs)).foundProjects;
        yield* write({ foundProjects: { status: 'reading' } });
        const projects = yield* findAgentHistoryProjects().pipe(
          Effect.onError(() => write({ foundProjects: before })),
        );
        yield* write({
          foundProjects: {
            status: 'read',
            // The window's own folder is already open.
            projects: projects.filter(({ path }) => path !== root),
          },
        });
      }).pipe(
        findProjectsLane.withPermit,
        Effect.mapError(
          (cause) =>
            new Rejected({
              reason: `Your ${HISTORY_SOURCES} history could not be read: ${cause.message}`,
            }),
        ),
      );
    });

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
      const listed = foundProjects.projects.flatMap(({ path }) =>
        paths.includes(path) ? [path] : [],
      );
      const opened: string[] = [];
      const outcome = yield* Effect.exit(
        Effect.forEach(
          listed,
          (path) =>
            projects.open(path).pipe(
              Effect.andThen(Effect.sync(() => opened.push(path))),
              Effect.andThen(
                SubscriptionRef.update(inputs, (s): Inputs =>
                  s.foundProjects?.status === 'read'
                    ? {
                        ...s,
                        foundProjects: {
                          status: 'read',
                          projects: s.foundProjects.projects.filter(
                            (found) => found.path !== path,
                          ),
                        },
                      }
                    : s,
                ),
              ),
            ),
          { discard: true },
        ),
      );
      const [first] = opened;
      if (first !== undefined) yield* projects.show(first);
      yield* outcome;
    });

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
