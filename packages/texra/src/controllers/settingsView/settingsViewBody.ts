/**
 * The settings view's body, once for both GUI hosts. The extension and the
 * desktop each answered the same commands with the same controllers, the same
 * refresh tails and the same error sentences, drifting apart one case at a
 * time; the body lives here and a host binds a table of what it performs its
 * own way: how it asks and tells the user, and how it opens a file or picks a
 * folder. The launchers follow the app signals its writes announce.
 *
 * `serve` answers the procedures (`SettingsRpcs`) of one open view: one
 * `RpcServer` in the scope the host gives it, which is the view's lifetime.
 * The view's `state` call builds the pages and follows their inputs, so a
 * view that is not open costs no reads. A command runs on the host's `fork`
 * instead: closing the view leaves it running. The binding table is
 * `settingsHostBindings.ts`; what only some hosts have (an editor's
 * extensions and settings) is the `EditorIntegration` the process serves.
 */
import { Effect, FileSystem, Stream, SubscriptionRef } from 'effect';
import { RpcServer } from 'effect/rpc';
import { type KeyPlanRoute, routedApiKeyProvider } from '@texra-ai/llm';

import {
  modelPickerChanges,
  PlanQuotas,
  setModelEnabled,
  Skills,
} from '@texra-ai/worldline/host';
import {
  Settings,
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
  settingsPresentation,
  type HostEffect,
  type SettingsInput,
  type SettingsInputCounts,
  type SettingsPage,
  type SettingsProcedures,
  type SettingsViewBodyPorts,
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
import { serveOverMessages } from '@texra/shared/rpcOverMessages';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import {
  SettingsRpcs,
  type SettingsHostState,
  type SettingsServerEnvelope,
  type StateSettingValue,
} from '@texra/shared/settingsView/settingsViewMessages';
import { ACCOUNT_OUTCOME, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import {
  CODING_PLAN_BY_API_PROVIDER,
  codingPlanForUsageSetting,
} from '@texra/shared/model/codingPlans';
import type { ProcessServices } from '@texra-ai/worldline/host';

/**
 * Build the settings body over one host's bindings. Each page is rebuilt
 * as the inputs it follows change, so a mutation writes and says
 * which input it changed, and the pages' dependencies are spelled once, at
 * the pages.
 */
export const makeSettingsViewBody = Effect.fn('makeSettingsViewBody')(
  function* (ports: SettingsViewBodyPorts) {
    const { bindings, roots } = ports;
    const inputs = yield* SubscriptionRef.make<SettingsInputCounts>({});

    const present = settingsPresentation(ports, inputs);
    const { notice, alert, report, reported, changed, finish, run } = present;

    // ── Controllers ──

    const toolsPage = settingsToolCommands({ roots, bindings, present });
    const pluginProcedures = settingsPluginCommands({
      roots,
      bindings,
      present,
    });

    // ── Pages ──

    let revision = 0;
    const pages: readonly SettingsPage[] = [
      // Each row read with its own default and validation.
      {
        follows: ['settings'],
        build: Effect.map(
          Effect.forEach(TEXRA_SETTINGS.settingsPageRows, (entry) =>
            Effect.map(
              Settings.get(roots, entry),
              (value) => [entry.key, value] as const,
            ),
          ),
          (values) => ({
            settings: {
              revision: ++revision,
              values: Object.fromEntries(values),
            },
          }),
        ),
      },
      {
        follows: ['settings', 'credentials'],
        build: Effect.map(buildProfilePage(roots), (profile) => ({ profile })),
      },
      {
        follows: ['settings', 'credentials', 'models'],
        build: Effect.map(buildModelSelectionPage(roots), (models) => ({
          models,
        })),
      },
      // A plugin's skills are listed on the Skills page as `<plugin>:<name>`.
      {
        follows: ['settings', 'plugins'],
        build: Effect.map(Skills.display(roots), (skills) => ({ skills })),
      },
      {
        follows: ['subscriptions'],
        build: Effect.map(
          subscriptionAuthStatuses(roots),
          (subscriptionAuth) => ({ subscriptionAuth }),
        ),
      },
      {
        follows: ['usage'],
        build: Effect.map(allSubscriptionUsage(roots), (subscriptionUsage) => ({
          subscriptionUsage,
        })),
      },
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
        // The page shows the account in use; one that took over is said.
        Effect.flatMap(provider.signOut(account), (result) => {
          const report = signOutReport(providerId, result);
          return notice(
            result.nowUsing === undefined
              ? report.signedOut
              : `${report.signedOut} ${report.preference}`,
          );
        }),
      );
    };
    const useSubscriptionAccount = (
      providerId: SubscriptionProviderId,
      account: string,
    ) => {
      const { label } = SUBSCRIPTION_AUTH_COPY[providerId];
      return subscriptionChange(
        `Could not switch the ${label} account`,
        Effect.asVoid(subscriptionProvider(providerId).switchTo(account)),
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

    const procedures = {
      setProviderKey: ({ provider }) =>
        run(keyAction(setProviderKey(bindings.dialogs, provider))),
      removeProviderKey: ({ provider }) =>
        run(keyAction(removeProviderKey(bindings.dialogs, provider))),
      openExternalUrl: ({ url }) =>
        run(bindings.externalOpener.openExternal(url)),
      // The Models page and the launcher both follow the stored selection,
      // including edits by the terminal or another window.
      setModelEnabled: ({ modelName, enabled }) =>
        run(setModelEnabled({ model: modelName, enabled, stores: roots })),
      updateStateSetting: ({ key, value }) =>
        run(updateStateSetting(key, value)),
      setSkillEnabled: ({ key, item, enabled }) =>
        run(toggleSkill(key, item, enabled)),

      // ── Subscriptions ──
      signInSubscription: ({ provider, account }) =>
        run(signInSubscription(provider, account)),
      signOutSubscription: ({ provider, account }) =>
        run(signOutSubscription(provider, account)),
      useSubscriptionAccount: ({ provider, account }) =>
        run(useSubscriptionAccount(provider, account)),
      removeSubscriptionAccount: ({ provider, account }) =>
        run(removeSubscriptionAccount(provider, account)),
      setSubscriptionPreference: ({ provider, enabled }) =>
        run(setSubscriptionPreference(provider, enabled)),
      refreshSubscriptionUsage: () =>
        run(
          Effect.andThen(
            PlanQuotas.use((quotas) => quotas.invalidate()),
            changed('usage'),
          ),
        ),

      // A memory folder no note was ever written to is made first.
      openMemoryFolder: ({ folder }) => {
        const { path } = memoryFolders(roots)[folder];
        return run(
          reported(
            'Failed to open memory folder',
            Effect.flatMap(FileSystem.FileSystem, (fs) =>
              Effect.andThen(
                fs.makeDirectory(path, { recursive: true }),
                bindings.openDirectory(path),
              ),
            ),
          ),
        );
      },
      ...toolsPage.procedures,
      ...pluginProcedures,
    } satisfies Omit<SettingsProcedures, 'state' | 'targets'>;

    // ── The state one open view is sent ──

    /** Now, and each time the view is shown again or an input in `follows`
     *  changes. Inputs that arrive while a reader works are answered once
     *  more, not once each. */
    const moved = (follows: readonly SettingsInput[]) =>
      SubscriptionRef.changes(inputs).pipe(
        Stream.map((counts) =>
          ['view' as const, ...follows].map((key) => counts[key] ?? 0).join(),
        ),
        Stream.changes,
        Stream.buffer({ capacity: 1, strategy: 'sliding' }),
      );
    const state = Stream.unwrap(
      Effect.gen(function* () {
        const shown = yield* SubscriptionRef.make<SettingsHostState>({});
        const show = (page: SettingsHostState) =>
          SubscriptionRef.update(shown, (known) => ({ ...known, ...page }));
        yield* Effect.forEach(pages, ({ follows, build }) =>
          moved(follows).pipe(
            Stream.runForEach(() => finish(Effect.flatMap(build, show))),
            Effect.forkScoped,
          ),
        );
        // The re-probe's network checks never hold a page back.
        yield* moved([]).pipe(
          Stream.runForEach(() => finish(toolsPage.refresh)),
          Effect.forkScoped,
        );
        // Only the latest state matters to a view that reads slowly.
        return SubscriptionRef.changes(shown).pipe(
          Stream.buffer({ capacity: 1, strategy: 'sliding' }),
        );
      }),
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
      /**
       * Serve one open view for the caller's scope: `send` posts to it, and
       * `targets` is where the host asks it to go. Answers what takes each
       * message the view sends.
       */
      serve: Effect.fnUntraced(function* (
        send: (message: SettingsServerEnvelope) => Effect.Effect<void>,
        targets: Stream.Stream<SettingsTarget>,
      ) {
        const { protocol, receive } = yield* serveOverMessages(
          (client, message) => send({ client, message }),
        );
        yield* RpcServer.make(SettingsRpcs).pipe(
          Effect.provide(
            SettingsRpcs.toLayer({
              ...procedures,
              state: () => state,
              targets: () => targets,
            }),
          ),
          Effect.provideService(RpcServer.Protocol, protocol),
          Effect.forkScoped,
        );
        return receive;
      }),
      /** Say an input changed; the host says the open view is shown again. */
      changed,
      signInSubscription,
      /**
       * Follow, until interrupted, what feeds the inputs whether or not a
       * view is open: this workspace's tool availability (the Plugins page)
       * and the app signals below. Every follower is a child fiber started at
       * once, so it is subscribed by the end of the turn that forks this.
       */
      follow: Effect.forEach(
        [
          toolsPage.followToolAvailability,
          modelPickerChanges('enabled').pipe(
            Stream.runForEach(() => changed('models')),
          ),
          // A provider key written by any writer (a command, another
          // window). OAuth tokens and other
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
