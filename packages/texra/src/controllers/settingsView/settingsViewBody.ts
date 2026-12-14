/**
 * The settings view's body, once for both GUI hosts. The extension and the
 * desktop each answered the same commands with the same controllers, the same
 * refresh tails and the same error sentences, drifting apart one case at a
 * time; the body lives here and a host binds a table of what it performs its
 * own way: how a message reaches its view, how it asks and tells the user,
 * and how it opens a file or picks a folder. The launchers follow the app
 * signals its writes announce.
 *
 * The body answers every command; a host hands each message its view sent,
 * unparsed, to the body's `handleMessage`, and what only some hosts
 * can do (an editor's extensions and settings) is a binding the host fills
 * or leaves out. The binding table is `settingsHostBindings.ts`.
 */
import {
  Cause,
  Effect,
  FileSystem,
  Predicate,
  Result,
  Schema,
  Stream,
  SubscriptionRef,
} from 'effect';
import { type KeyPlanRoute, routedApiKeyProvider } from '@texra-ai/llm';

import {
  modelPickerChanges,
  PlanQuotas,
  setModelEnabled,
  Skills,
  withSessionFs,
} from '@texra-ai/worldline/host';
import {
  Settings,
  type StorageFs,
  emitAppSignal,
  memoryFolders,
  type AppSignal,
  type AppSignalPayloads,
} from '@texra-ai/worldline/plugins';
import {
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
} from '@texra-ai/worldline/schemas';
import { appSignalStream } from '@texra-ai/worldline/host';
import {
  announceSignIn,
  signOutReport,
  subscriptionAuthStatuses,
  subscriptionProvider,
  type SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import { allSubscriptionUsage } from '@texra/controllers/modelAccess/subscriptionUsage/subscriptionUsage';
import { setModelAccessPreference } from '@texra/controllers/modelAccess/modelAccessPreference';
import {
  hostStatePage,
  settingsPresentation,
  type HostEffect,
  type SettingsHostBindings,
  type SettingsInput,
  type SettingsInputCounts,
  type SettingsPage,
  type SettingsViewInboundHandlerRegistry,
} from '@texra/controllers/settingsView/settingsHostBindings';
import { buildModelSelectionPage } from '@texra/controllers/settingsView/modelSelection';
import { settingsPluginCommands } from '@texra/controllers/settingsView/settingsPluginCommands';
import {
  buildProfilePage,
  removeProviderKey,
  setProviderKey,
} from '@texra/controllers/settingsView/providerKeyActions';
import { settingsToolCommands } from '@texra/controllers/settingsView/settingsToolCommands';
import {
  applyStateSettingUpdate,
  setSkillEnabled,
  type StateSettingUpdateResult,
  type WritableRow,
} from '@texra/controllers/settingsView/stateSettingWrite';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import {
  DERIVED_SETTINGS_SNAPSHOTS,
  type SettingsViewInboundMessage,
  SettingsViewInboundMessageSchema,
  type StateSettingValue,
} from '@texra/shared/settingsView/settingsViewMessages';
import { ACCOUNT_OUTCOME, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import {
  CODING_PLAN_BY_API_PROVIDER,
  codingPlanForUsageSetting,
} from '@texra/shared/model/codingPlans';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { ProcessServices } from '@texra-ai/worldline/host';

type SettingsHandlers = SettingsViewInboundHandlerRegistry<
  ProcessServices | StorageFs
>;

interface SettingsViewBodyPorts {
  readonly roots: WorkspaceRoots;
  readonly bindings: SettingsHostBindings;
}

/**
 * Build the settings body over one host's bindings. Each page is rebuilt
 * and sent as the inputs it follows change, so a mutation writes and says
 * which input it changed, and the pages' dependencies are spelled once, at
 * the pages.
 */
export const makeSettingsViewBody = Effect.fn('makeSettingsViewBody')(
  function* (ports: SettingsViewBodyPorts) {
    const { bindings, roots } = ports;
    const inputs = yield* SubscriptionRef.make<SettingsInputCounts>({});

    const present = settingsPresentation(bindings, inputs);
    const { notice, alert, report, reported, changed } = present;

    // ── Controllers ──

    const toolsPage = settingsToolCommands({ roots, bindings, present });
    const pluginsPage = settingsPluginCommands({ roots, bindings, present });

    // ── Pages ──

    const pages: ReadonlyArray<SettingsPage<ProcessServices | StorageFs>> = [
      // A derived snapshot is the catalog rows tagged for it, each read
      // with its row's default and validation.
      ...DERIVED_SETTINGS_SNAPSHOTS.map((snapshot) => ({
        follows: ['settings'] as const,
        build: Effect.map(
          Effect.forEach(TEXRA_SETTINGS.snapshotEntries(snapshot), (entry) =>
            Effect.map(
              Settings.get(roots, entry),
              (value) => [entry.key, value] as const,
            ),
          ),
          (values) => ({
            command: SETTINGS_VIEW_COMMANDS.UPDATE_SETTINGS_SNAPSHOT,
            snapshot,
            values: Object.fromEntries(values),
          }),
        ),
      })),
      hostStatePage(
        'profile',
        ['settings', 'credentials'],
        buildProfilePage(roots),
      ),
      hostStatePage(
        'models',
        ['settings', 'credentials', 'models'],
        buildModelSelectionPage(roots),
      ),
      // A plugin's skills are listed on the Skills page as `<plugin>:<name>`.
      hostStatePage('skills', ['settings', 'plugins'], Skills.display(roots)),
      hostStatePage(
        'subscriptionAuth',
        ['subscriptions'],
        subscriptionAuthStatuses(roots),
      ),
      hostStatePage(
        'subscriptionUsage',
        ['usage'],
        allSubscriptionUsage(roots),
      ),
      ...toolsPage.pages,
    ];

    // ── What a change runs beyond this view ──

    /**
     * A credential changed: this view's pages follow `credentials`, and a
     * coding plan's usage is read again. The launchers follow the store's
     * own `credentialChanged`.
     */
    const credentialsChanged: (plan?: KeyPlanRoute) => HostEffect = Effect.fn(
      'credentialsChanged',
    )(function* (plan?: KeyPlanRoute) {
      if (plan) yield* PlanQuotas.use((quotas) => quotas.invalidate(plan));
      yield* changed('credentials');
      if (plan) yield* changed('usage');
    });
    /** Run a subscription mutation, report its failure, and show the pages
     *  the subscription whatever the mutation did. The mutation's own
     *  writes announce the change to every launcher. */
    const subscriptionChange = <E>(
      failure: string,
      work: Effect.Effect<void, E, ProcessServices>,
    ) =>
      reported(failure, work).pipe(
        Effect.andThen(changed('subscriptions')),
        Effect.andThen(credentialsChanged()),
      );
    /** Every sign-in entry point of a window (the Models page, the
     *  welcome page, a command) ends here, so each tells the user the
     *  same thing and repaints the same pages. */
    const signInSubscription = (
      providerId: SubscriptionProviderId,
      account?: string,
    ) =>
      subscriptionChange(
        ACCOUNT_OUTCOME.signInFailed(SUBSCRIPTION_AUTH_COPY[providerId].label),
        announceSignIn(
          providerId,
          bindings.signInSubscription(providerId, account),
          notice,
        ),
      );
    const signOutSubscription = (
      providerId: SubscriptionProviderId,
      account: string,
    ) => {
      const provider = subscriptionProvider(providerId);
      return subscriptionChange(
        ACCOUNT_OUTCOME.signOutFailed(SUBSCRIPTION_AUTH_COPY[providerId].label),
        // The page shows the switch and the account in use; a switch left
        // on is said, and so is the account that took over.
        Effect.flatMap(provider.signOut(roots, account), (result) => {
          const report = signOutReport(providerId, result);
          return Effect.andThen(
            notice(
              result.nowUsing === undefined
                ? report.signedOut
                : `${report.signedOut} ${report.preference}`,
            ),
            report.preferenceFailed ? alert(report.preference) : Effect.void,
          );
        }),
      );
    };
    const useSubscriptionAccount = (
      providerId: SubscriptionProviderId,
      account: string,
    ) => {
      const { label, subscriptionLabel } = SUBSCRIPTION_AUTH_COPY[providerId];
      return subscriptionChange(
        `Could not switch the ${label} account`,
        Effect.flatMap(
          subscriptionProvider(providerId).switchTo(account),
          (used) =>
            notice(ACCOUNT_OUTCOME.nowUsing(subscriptionLabel, used.label)),
        ),
      );
    };
    const removeSubscriptionAccount = (
      providerId: SubscriptionProviderId,
      account: string,
    ) =>
      subscriptionChange(
        `Could not remove the ${SUBSCRIPTION_AUTH_COPY[providerId].label} account`,
        subscriptionProvider(providerId).remove(account),
      );
    /** A subscription switched on while signed out is not written: the
     *  window's sign-in follows, which turns it on when it succeeds. */
    const setSubscriptionPreference = (
      providerId: SubscriptionProviderId,
      enabled: boolean,
    ) =>
      subscriptionChange(
        `Could not update the ${SUBSCRIPTION_AUTH_COPY[providerId].label} subscription preference`,
        Effect.flatMap(
          setModelAccessPreference(roots, providerId, enabled),
          (outcome) =>
            outcome === 'needs-sign-in'
              ? signInSubscription(providerId)
              : Effect.void,
        ),
      );

    // ── Catalog-backed settings rows ──

    // Every outcome is sent back, so a rejected edit shows the stored value.
    const settingWritten = Effect.fn('settingWritten')(function* (
      entry: WritableRow,
      result: StateSettingUpdateResult,
    ) {
      if (result.kind === 'failed')
        yield* result.shownAs === 'notice'
          ? notice(result.error.message)
          : alert(result.error.message);
      yield* changed('settings');
      if (result.kind !== 'applied') return;
      // A row that re-routes models changes what the credentials page says.
      if (entry.invalidatesModelOptions) {
        yield* credentialsChanged();
      }
      if (codingPlanForUsageSetting(entry.key) !== undefined) {
        yield* changed('usage');
      }
    });

    const updateStateSetting = (key: string, value: StateSettingValue) => {
      // The webview names the key: only a row this view renders is written.
      const entry = TEXRA_SETTINGS.settingsViewByKey(key);
      return entry === undefined
        ? Effect.void
        : Effect.flatMap(
            applyStateSettingUpdate(entry, value, roots),
            (result) => settingWritten(entry, result),
          );
    };

    const toggleSkill = (
      key: (
        | typeof DISABLED_SKILLS_SETTING
        | typeof DISABLED_SKILL_SOURCES_SETTING
      )['key'],
      item: string,
      enabled: boolean,
    ) => {
      const row =
        key === DISABLED_SKILLS_SETTING.key
          ? DISABLED_SKILLS_SETTING
          : DISABLED_SKILL_SOURCES_SETTING;
      return setSkillEnabled(row, item, enabled, roots).pipe(
        Effect.flatMap((result) => settingWritten(row, result)),
      );
    };

    // A failed key write is reported, and the profile and the Models page
    // show the key as it is.
    const keyAction = (action: ReturnType<typeof setProviderKey>) =>
      action.pipe(
        Effect.catchTag('ProviderKeyActionFailed', (error) =>
          Effect.andThen(
            report(error.message, error.cause),
            changed('credentials'),
          ),
        ),
      );

    const handlers = {
      // The view (re)opened: every page is sent, and this workspace's tools
      // are probed again (a follower below), which the Plugins page follows.
      webviewReady: () => changed('view'),
      setProviderKey: (message) =>
        keyAction(setProviderKey(bindings.dialogs, roots, message.provider)),
      removeProviderKey: (message) =>
        keyAction(removeProviderKey(bindings.dialogs, roots, message.provider)),
      openExternalUrl: (message) =>
        bindings.externalOpener.openExternal(message.url),
      setModelEnabled: (message) =>
        setModelEnabled({
          model: message.modelName,
          enabled: message.enabled,
          stores: roots,
        }).pipe(
          Effect.andThen(changed('settings')),
          Effect.andThen(emitAppSignal('modelAccessChanged', undefined)),
        ),
      updateStateSetting: (message) =>
        updateStateSetting(message.key, message.value),
      setSkillEnabled: (message) =>
        toggleSkill(message.key, message.item, message.enabled),

      // ── Subscriptions ──
      signInSubscription: (message) =>
        signInSubscription(message.provider, message.account),
      signOutSubscription: (message) =>
        signOutSubscription(message.provider, message.account),
      useSubscriptionAccount: (message) =>
        useSubscriptionAccount(message.provider, message.account),
      removeSubscriptionAccount: (message) =>
        removeSubscriptionAccount(message.provider, message.account),
      setSubscriptionPreference: (message) =>
        setSubscriptionPreference(message.provider, message.enabled),
      getSubscriptionUsage: (message) =>
        Effect.andThen(
          message.forceRefresh
            ? PlanQuotas.use((quotas) => quotas.invalidate())
            : Effect.void,
          changed('usage'),
        ),

      // A memory folder no note was ever written to is made first.
      openMemoryFolder: ({ folder }) => {
        const { path } = memoryFolders(roots)[folder];
        return reported(
          'Failed to open memory folder',
          Effect.flatMap(FileSystem.FileSystem, (fs) =>
            Effect.andThen(
              fs.makeDirectory(path, { recursive: true }),
              bindings.openDirectory(path),
            ),
          ),
        );
      },
      ...toolsPage.handlers,
      ...pluginsPage.handlers,
    } satisfies SettingsHandlers;

    // ── The boundary every settings program finishes on ──

    const finish = <E>(
      work: Effect.Effect<void, E, ProcessServices | StorageFs>,
    ): Effect.Effect<void, never, ProcessServices> =>
      withSessionFs(roots, work).pipe(
        Effect.catchCause((cause) => {
          if (Cause.hasInterruptsOnly(cause)) return Effect.void;
          return report(
            'The settings view could not complete that action',
            Cause.squash(cause),
          );
        }),
      );

    /** Build the first snapshot when the view is ready, then follow its
     *  inputs. A catalog change before first open has no receiver. */
    const moved = (follows: readonly SettingsInput[]) =>
      SubscriptionRef.changes(inputs).pipe(
        Stream.dropWhile((counts) => counts.view === undefined),
        Stream.map((counts) =>
          ['view' as const, ...follows].map((key) => counts[key] ?? 0).join(),
        ),
        Stream.changes,
      );

    /** Rebuild and send `page` each time an input it follows changes, one
     *  build at a time; inputs that arrive during a build are answered by one
     *  more build. */
    const followPage = (page: SettingsPage<ProcessServices | StorageFs>) =>
      moved(page.follows).pipe(
        Stream.buffer({ capacity: 1, strategy: 'sliding' }),
        Stream.runForEach(() => finish(bindings.post(page.build))),
      );
    /** Turn each app signal the view follows into the input it changes. */
    const followSignal = <K extends AppSignal>(
      signal: K,
      input: (
        payload: AppSignalPayloads[K],
      ) => Effect.Effect<void, Error, ProcessServices> | undefined,
    ) =>
      Stream.runForEach(appSignalStream(signal), (payload) =>
        finish(input(payload) ?? Effect.void),
      );

    return {
      /** Finish the program one message from the view selects. One that
       *  does not parse is drift between the view and this body; every click
       *  either runs its command or says why it did not. */
      handleMessage(raw: unknown): Effect.Effect<void, never, ProcessServices> {
        const parsed = Schema.decodeUnknownResult(
          SettingsViewInboundMessageSchema,
        )(raw);
        if (Result.isFailure(parsed)) {
          const command =
            Predicate.hasProperty(raw, 'command') &&
            typeof raw.command === 'string'
              ? raw.command
              : 'unknown';
          return report(
            `Settings could not handle the '${command}' request`,
            parsed.failure,
          );
        }
        const message = parsed.success;
        return finish(
          Effect.suspend(() => {
            // cast: the discriminant selects exactly this handler's member of
            // the union.
            const run = handlers[message.command] as (
              message: SettingsViewInboundMessage,
            ) => Effect.Effect<unknown, Error, ProcessServices | StorageFs>;
            return run(message);
          }).pipe(Effect.asVoid),
        );
      },
      /** Say an input changed; the host says the view was revealed. */
      changed,
      signInSubscription,
      /**
       * Follow, until interrupted, every page's inputs and what feeds them:
       * this workspace's tool availability (the Plugins page) and the app
       * signals below. Every follower is a child fiber started at once, so it
       * is subscribed by the end of the turn that forks this.
       */
      follow: Effect.forEach(
        [
          ...pages.map(followPage),
          toolsPage.followToolAvailability,
          modelPickerChanges('enabled').pipe(
            Stream.runForEach(() => changed('models')),
          ),
          // The re-probe's network checks never hold the
          // view's ready answer, so the host's tab reveal is not kept waiting.
          moved([]).pipe(Stream.runForEach(() => finish(toolsPage.refresh))),
          // A provider key written by any writer (the setup agent's
          // `unset_api_key`, another window). OAuth tokens and other
          // secrets are not provider keys, so they change nothing here.
          followSignal('credentialChanged', ({ key }) => {
            const provider = routedApiKeyProvider(key);
            return provider === undefined
              ? undefined
              : credentialsChanged(
                  CODING_PLAN_BY_API_PROVIDER.get(provider)?.usageRoute,
                );
          }),
        ],
        (follower) => Effect.forkChild(follower, { startImmediately: true }),
        { discard: true },
      ).pipe(Effect.andThen(Effect.never)),
    };
  },
);
