/**
 * The `host` snapshot of one session:
 * what the shell renders but does not own. It rides on every frame that
 * follows a change and on every subscribe, so a surface never asks for a
 * catalog and never holds a stale one. Every producer is a read the host
 * already owns; nothing here is a fact about a run (`SessionView`) or a
 * choice of the user's (`Surface`). The model options, the file lists, the recent
 * commits and the onboarding funnel are host-neutral; the host injects its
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
 */
import {
  Array as Arr,
  Effect,
  Equal,
  type FileSystem,
  Option,
  Predicate,
  type Path,
  type Scope,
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
  workspaceEnvironmentLayer,
} from '@texra-ai/worldline/host';
import {
  logFailure,
  type AppSignals,
  type Secrets,
  AppState,
  ToolRegistry,
} from '@texra-ai/worldline/plugins';
import { ensureError } from '@texra-ai/worldline/schemas';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { isPathWithin } from '@texra-ai/worldline/node';
import { routedApiKeyProvider } from '@texra-ai/llm';
import type { HttpClient } from 'effect/http';
import {
  emptyHostSnapshot,
  projectDisplayOf,
  type HostSnapshot,
  type MissingTool,
} from '@texra/shared/session/hostSnapshot';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { TexraPlugin } from '@texra/tools/registry';
import { planUsageOf } from '@texra/controllers/modelAccess/subscriptionUsage/subscriptionUsage';
import { workspaceInputFiles } from '@texra/controllers/session/workspaceFileOptions';
import { getProviderDisplayName } from '@texra/model/providerPresentation';
import {
  readSetupModels,
  setupLaunchModelOf,
} from '@texra/model/setupCredentialAccess';
import { loadModelOptions } from '@texra/model/modelOptions';
import { missingDependencyTools } from '@latex/latexToolchain';
import {
  deriveOnboardingFunnelState,
  ONBOARDING_FLAG_KEYS,
  readOnboardingFlags,
  setOnboardingDeclined,
} from '@texra/controllers/onboarding/onboardingFunnel';
import { findAgentHistoryProjects } from '@texra/controllers/onboarding/agentHistoryProjects';
import type { PlatformError } from 'effect/PlatformError';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';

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
  /** Whether this host shows the setup notices: the lost-credential banner,
   *  the tools this machine lacks, and the offer to start a project (a
   *  sample, an Overleaf clone, an arXiv download) while the folder has no
   *  LaTeX files. A host with its own setup surfaces shows none of them. */
  setupNotices: boolean;
  /** Whether the host's window can open another folder as a project: the
   *  welcome page then offers the folders other agents' history names. */
  opensProjects: boolean;
}

/** What the producers write; the snapshot is {@link snapshotOf} of it. */
interface Inputs {
  /** False until the read of every input the source starts at open has
   *  finished, so the shell never paints an empty model list. */
  readonly loaded: boolean;
  readonly modelOptions: HostSnapshot['modelOptions'];
  readonly planUsage: HostSnapshot['planUsage'];
  readonly workspaceRoots: HostSnapshot['workspaceRoots'];
  /** The project's files a program can take as input; a project with
   *  none is offered the project starter. */
  readonly inputFiles: readonly string[];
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

export interface HostSnapshotSource {
  /** The snapshot as the inputs change, from the first read on. */
  readonly changes: Stream.Stream<HostSnapshot>;
  /** Whether a usable credential exists, as each check answers. */
  readonly credentialUsable: Stream.Stream<boolean>;
  /** The project's files changed on disk outside TeXRA. TeXRA's own writes
   *  (`workspaceFilesWritten`) are followed by the source itself. */
  readonly refreshFiles: Effect.Effect<
    void,
    never,
    FileSystem.FileSystem | Path.Path
  >;
  /** Each write TeXRA made inside the project, for a host view of the
   *  project's files beside the launcher (the desktop's file tree). */
  readonly filesWritten: Stream.Stream<void, never, AppSignals>;
  /** Read the plans' quotas again, each as the process knows it now. */
  readonly refreshUsage: Effect.Effect<
    void,
    never,
    PlanQuotas | HttpClient.HttpClient | Secrets
  >;
  /** A tool may have been installed: the missing tools are checked again,
   *  with the credential. */
  readonly refreshHostBanners: Effect.Effect<
    void,
    never,
    ChildProcessSpawner | Secrets | SubscriptionAccounts
  >;
  /** The workspace folders changed. */
  readonly refreshWorkspaceRoots: Effect.Effect<void>;
  /** The one recorder per process started or stopped. */
  setRecording(recording: HostSnapshot['recording']): Effect.Effect<void>;
  /** The user dismissed a notice for the rest of this session. */
  dismissBanner(banner: DismissibleBanner): Effect.Effect<void>;
  /** Where the window's tasks run, when the user should be told: its
   *  service link holds no service (`ServiceLink.away`), or its folder's
   *  tasks run in this process; null otherwise. */
  setServiceBanner(
    banner: HostSnapshot['banners']['service'],
  ): Effect.Effect<void>;
  /** Read Claude Code's and Codex's session history for the folders worked
   *  in, on the user's ask. A read that fails leaves the offer as it was. */
  readonly findProjects: Effect.Effect<
    void,
    PlatformError,
    FileSystem.FileSystem | Path.Path
  >;
  /** Open the found folders among `paths` with `open`, one after another,
   *  each leaving the list as it opens: a folder that fails to open leaves
   *  the ones before it open and off the list. A path the list does not
   *  hold is not opened: the list is what the user was shown. */
  openFoundProjects<E, R>(
    paths: readonly string[],
    open: (path: string) => Effect.Effect<void, E, R>,
  ): Effect.Effect<void, E, R>;
}

/** A failed read keeps its fields' last values and says why at `warn`, so
 *  a single unavailable source never blanks the shell. */
const keepOnFailure =
  (what: string) =>
  <R>(load: Effect.Effect<void, Error, R>): Effect.Effect<void, never, R> =>
    load.pipe(
      Effect.catch(
        logFailure(CHANNEL, `The host snapshot could not read ${what}`),
      ),
    );

/**
 * The project's display record, the process's tool table and the model
 * options, assembled per session for the caller's scope: the scope holds the
 * followers of the onboarding flags, the model options and the credential.
 */
export const openHostSnapshotSource = Effect.fn('openHostSnapshotSource')(
  function* (
    options: HostSnapshotSourceOptions,
  ): Effect.fn.Return<
    HostSnapshotSource,
    never,
    | Scope.Scope
    | AppState
    | AppSignals
    | Secrets
    | SubscriptionAccounts
    | PlanQuotas
    | HttpClient.HttpClient
    | FileSystem.FileSystem
    | Path.Path
    | ChildProcessSpawner
    | ToolRegistry
  > {
    const { roots } = options;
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
    const inputs = yield* SubscriptionRef.make<Inputs>({
      loaded: false,
      modelOptions: [],
      planUsage: [],
      workspaceRoots: options.workspaceRoots(),
      inputFiles: [],
      missingTools: [],
      recording: null,
      service: null,
      dismissed: new Set(),
      setup: undefined,
      foundProjects: options.opensProjects ? { status: 'idle' } : null,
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
     * never wait on each other.
     */
    const producer = Effect.fnUntraced(function* <R>(
      what: string,
      load: Effect.Effect<void, Error, R>,
    ) {
      const lane = yield* Semaphore.make(1);
      // The producer is the returned effect, run once per read.
      // @effect-diagnostics-next-line returnEffectInGen:off
      return keepOnFailure(what)(load).pipe(lane.withPermit);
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
          planUsage: planUsage.flatMap((usage) =>
            usage === undefined ||
            ('unknown' in usage && usage.unknown === 'missing_credentials')
              ? []
              : [usage],
          ),
        });
      }).pipe(underProjectEnv),
    );
    const loadFiles = yield* producer(
      'the project files',
      Effect.flatMap(workspaceInputFiles(root), (inputFiles) =>
        write({ inputFiles }),
      ),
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

    // The flags are user-scoped and may be written by another process.
    yield* appState.changes(ONBOARDING_FLAG_KEYS).pipe(
      Stream.runForEach(() => loadFlags),
      Effect.forkScoped,
    );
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
    // Establish the preferences baseline before the first refresh reads the
    // catalog. A write during that read stays on the same subscription.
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
    // Any secret written (`credentialChanged`) may change the credential;
    // only a provider's API key, or a model-access preference or
    // enabled-model write (`modelAccessChanged`), changes the models listed,
    // so an OAuth refresh or a GitHub token reloads no catalog. A sign-in
    // announces its token write, then its preference (`modelAccessChanged`).
    const providerKey = ({ key }: { readonly key: string }) =>
      routedApiKeyProvider(key) !== undefined;
    yield* follow(
      Stream.filter(
        yield* subscribeAppSignal('credentialChanged'),
        Predicate.not(providerKey),
      ),
      loadCredential,
    );
    yield* follow(
      Stream.merge(
        Stream.filter(
          yield* subscribeAppSignal('credentialChanged'),
          providerKey,
        ),
        yield* subscribeAppSignal('modelAccessChanged'),
      ),
      Effect.andThen(loadCredential, loadModels).pipe(
        Effect.andThen(loadUsage),
      ),
    );
    // A write TeXRA made inside the project (an accepted edit, a service
    // task's file) can add a file the launcher lists, on every host alike;
    // a host may also follow edits made outside TeXRA (`refreshFiles`).
    const writtenInProject = ({
      absolutePaths,
    }: {
      readonly absolutePaths: readonly string[];
    }) =>
      root !== undefined &&
      absolutePaths.some((written) => isPathWithin(root, written));
    yield* follow(
      Stream.filter(
        yield* subscribeAppSignal('workspaceFilesWritten'),
        writtenInProject,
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

    /** The welcome page's band before the first check answers. */
    const uncheckedSetup = emptyHostSnapshot(project).setup;
    const snapshotOf = (s: Inputs): HostSnapshot => ({
      project,
      tools,
      modelOptions: s.modelOptions,
      planUsage: s.planUsage,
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
          s.inputFiles.length === 0 &&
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

    return {
      changes: SubscriptionRef.changes(inputs).pipe(
        Stream.filter((s) => s.loaded),
        Stream.map(snapshotOf),
      ),
      credentialUsable: SubscriptionRef.changes(inputs).pipe(
        Stream.map((s) => s.setup?.ready),
        Stream.filter((ready) => ready !== undefined),
        Stream.changes,
      ),
      refreshFiles: loadFiles,
      filesWritten: appSignalStream('workspaceFilesWritten').pipe(
        Stream.filter(writtenInProject),
        Stream.as(undefined),
      ),
      refreshUsage: loadUsage,
      refreshHostBanners: hostBanners,
      refreshWorkspaceRoots: Effect.suspend(() =>
        write({ workspaceRoots: options.workspaceRoots() }),
      ),
      setRecording: (recording) => write({ recording }),
      dismissBanner: (banner) =>
        SubscriptionRef.updateSome(inputs, (s) =>
          s.dismissed.has(banner)
            ? Option.none()
            : Option.some({
                ...s,
                dismissed: new Set([...s.dismissed, banner]),
              }),
        ),
      setServiceBanner: (service) => write({ service }),
      // One read at a time: a second ask waits for the first, so the offer
      // a failed read puts back is never another read's `reading`.
      findProjects: Effect.gen(function* () {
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
      }).pipe(findProjectsLane.withPermit),
      openFoundProjects: (paths, open) =>
        Effect.gen(function* () {
          const { foundProjects } = yield* SubscriptionRef.get(inputs);
          if (foundProjects?.status !== 'read') return;
          const listed = foundProjects.projects.flatMap(({ path }) =>
            paths.includes(path) ? [path] : [],
          );
          for (const opened of listed) {
            yield* open(opened);
            yield* SubscriptionRef.update(inputs, (s): Inputs =>
              s.foundProjects?.status === 'read'
                ? {
                    ...s,
                    foundProjects: {
                      status: 'read',
                      projects: s.foundProjects.projects.filter(
                        ({ path }) => path !== opened,
                      ),
                    },
                  }
                : s,
            );
          }
        }),
    };
  },
);
