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
import { routedApiKeyProvider } from '@texra-ai/llm';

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
  type SettingRow,
} from '@texra-ai/worldline/schemas';
import { appSignalStream } from '@texra-ai/worldline/host';
import {
  announceSignIn,
  signOutReport,
  signOutSubscription,
  subscriptionAuthStatuses,
  subscriptionCoordinator,
  switchSubscriptionAccount,
  type SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import {
  codingPlanSwitches,
  setModelAccessPreference,
} from '@texra/controllers/modelAccess/modelAccessPreference';
import {
  settingsPresentation,
  type SettingsInput,
  type SettingsInputCounts,
  type SettingsPage,
  type SettingsProcedures,
  type SettingsViewBodyPorts,
} from '@texra/controllers/settingsView/settingsHostBindings';
import { underProjectEnv } from '@texra/controllers/projectEnv';
import { buildModelSelectionPage } from '@texra/controllers/settingsView/modelSelection';
import { settingsPluginCommands } from '@texra/controllers/settingsView/settingsPluginCommands';
import { buildSubscriptionUsagePage } from '@texra/controllers/settingsView/subscriptionUsagePage';
import {
  providerKeyRows,
  removeProviderKey,
  setProviderKey,
} from '@texra/controllers/settingsView/providerKeyActions';
import { settingsToolCommands } from '@texra/controllers/settingsView/settingsToolCommands';
import {
  applyStateSettingUpdate,
  setSkillEnabled,
  settingNotWritten,
  SettingWriteFailed,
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

    const withProjectKeys = underProjectEnv(roots.workspace);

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
      // Each row read with its own default and validation. A plan's switch is
      // also written outside the view, which announces it as a credential.
      {
        follows: ['settings', 'credentials'],
        build: withProjectKeys(codingPlanSwitches(roots.config)).pipe(
          // Every other row is still shown. The keys' own page reports an
          // `.env` that cannot be read.
          Effect.catch((error) =>
            Effect.logWarning(
              `The coding plans are shown as stored: ${error.message}`,
            ).pipe(Effect.as({})),
          ),
          Effect.map((planSwitches) => ({
            settings: {
              revision: ++revision,
              hasProject: roots.workspace !== undefined,
              values: {
                ...Object.fromEntries(
                  TEXRA_SETTINGS.settingsPageRows.map((entry) => [
                    entry.key,
                    Settings.get(roots.config, entry),
                  ]),
                ),
                ...planSwitches,
              },
            },
          })),
        ),
      },
      {
        follows: ['settings', 'credentials'],
        build: Effect.map(
          withProjectKeys(providerKeyRows(roots.config)),
          (profile) => ({ profile }),
        ),
      },
      {
        follows: ['settings', 'credentials', 'models'],
        build: Effect.map(
          withProjectKeys(buildModelSelectionPage(roots.config)),
          (models) => ({ models }),
        ),
      },
      // A plugin's skills are listed on the Skills page as `<plugin>:<name>`.
      {
        follows: ['settings', 'plugins'],
        build: Effect.map(Skills.display(roots), (skills) => ({ skills })),
      },
      {
        follows: ['subscriptions'],
        build: Effect.map(
          subscriptionAuthStatuses(roots.config),
          (subscriptionAuth) => ({ subscriptionAuth }),
        ),
      },
      {
        follows: ['usage'],
        build: Effect.map(
          withProjectKeys(buildSubscriptionUsagePage(roots.config)),
          (subscriptionUsage) => ({ subscriptionUsage }),
        ),
      },
      ...toolsPage.pages,
    ];

    // ── What a change runs beyond this view ──

    /** Run a subscription mutation, report its failure, and show the page
     *  the subscription as it is, a refused change included. The mutation's
     *  own writes announce a change (`modelAccessChanged`) to every reader,
     *  this view among them. */
    const subscriptionChange = <E>(
      failure: string,
      work: Effect.Effect<void, E, ProcessServices>,
    ) => Effect.andThen(reported(failure, work), changed('subscriptions'));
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
    const signOut = (providerId: SubscriptionProviderId, account: string) =>
      subscriptionChange(
        ACCOUNT_OUTCOME.signOutFailed(SUBSCRIPTION_AUTH_COPY[providerId].label),
        // The page shows the account in use; one that took over is said.
        Effect.flatMap(signOutSubscription(providerId, account), (result) => {
          const report = signOutReport(providerId, result);
          return notice(
            result.nowUsing === undefined
              ? report.signedOut
              : `${report.signedOut} ${report.preference}`,
          );
        }),
      );
    const useSubscriptionAccount = (
      providerId: SubscriptionProviderId,
      account: string,
    ) => {
      const { label } = SUBSCRIPTION_AUTH_COPY[providerId];
      return subscriptionChange(
        `Could not switch the ${label} account`,
        Effect.asVoid(switchSubscriptionAccount(providerId, account)),
      );
    };
    const removeSubscriptionAccount = (
      providerId: SubscriptionProviderId,
      account: string,
    ) =>
      subscriptionChange(
        `Could not remove the ${SUBSCRIPTION_AUTH_COPY[providerId].label} account`,
        Effect.flatMap(subscriptionCoordinator(providerId), (coordinator) =>
          coordinator.remove(account),
        ),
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
          setModelAccessPreference(roots.config, providerId, enabled),
          (outcome) =>
            outcome === 'needs-sign-in'
              ? signInSubscription(providerId)
              : Effect.void,
        ),
      );

    // ── Catalog-backed settings rows ──

    // Every outcome is sent back, so a rejected edit shows the stored value.
    const reportWrite = <R>(
      entry: SettingRow,
      write: Effect.Effect<void, SettingWriteFailed, R>,
    ) =>
      write.pipe(
        Effect.andThen(
          codingPlanForUsageSetting(entry.key) === undefined
            ? Effect.void
            : changed('usage'),
        ),
        Effect.catch((error: SettingWriteFailed) =>
          (error.shownAs === 'notice' ? notice : alert)(error.message),
        ),
        Effect.andThen(changed('settings')),
      );

    const updateStateSetting = (key: string, value: StateSettingValue) => {
      // The webview names the key: only a row this view renders is written.
      const entry = TEXRA_SETTINGS.settingsViewByKey(key);
      return entry === undefined
        ? Effect.void
        : reportWrite(
            entry,
            // A plan's switch turns on only with the plan's key.
            withProjectKeys(applyStateSettingUpdate(entry, value, roots)).pipe(
              Effect.mapError((error) =>
                error instanceof SettingWriteFailed
                  ? error
                  : settingNotWritten(entry, error),
              ),
            ),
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
      return reportWrite(row, setSkillEnabled(row, item, enabled, roots));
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
        run(
          // A refused switch goes back to the stored value.
          setModelEnabled({
            model: modelName,
            enabled,
            config: roots.config,
          }).pipe(Effect.tapError(() => changed('models'))),
        ),
      updateStateSetting: ({ key, value }) =>
        run(updateStateSetting(key, value)),
      setSkillEnabled: ({ key, item, enabled }) =>
        run(toggleSkill(key, item, enabled)),

      // ── Subscriptions ──
      signInSubscription: ({ provider, account }) =>
        run(signInSubscription(provider, account)),
      signOutSubscription: ({ provider, account }) =>
        run(signOut(provider, account)),
      useSubscriptionAccount: ({ provider, account }) =>
        run(useSubscriptionAccount(provider, account)),
      removeSubscriptionAccount: ({ provider, account }) =>
        run(removeSubscriptionAccount(provider, account)),
      setSubscriptionPreference: ({ provider, enabled }) =>
        run(setSubscriptionPreference(provider, enabled)),
      refreshSubscriptionUsage: () =>
        run(
          Effect.andThen(
            PlanQuotas.use((quotas) => quotas.invalidate),
            changed('usage'),
          ),
        ),

      // A memory folder no note was ever written to is made first.
      openMemoryFolder: ({ folder }) => {
        const { path } = memoryFolders(roots)[folder];
        return run(
          reported(
            'Could not open memory folder',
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
          // window), whose coding plan's usage is then read again. OAuth
          // tokens and other secrets are not provider keys: a signed-in
          // account that changed is announced as `modelAccessChanged`.
          followSignal('credentialChanged', ({ key }) => {
            const provider = routedApiKeyProvider(key);
            if (provider === undefined) return undefined;
            const credentials = changed('credentials');
            return CODING_PLAN_BY_API_PROVIDER.get(provider)?.usageRoute
              ? Effect.andThen(credentials, changed('usage'))
              : credentials;
          }),
          // An account, a subscription preference or a row that re-routes
          // models, changed here, by a command or in another process. The
          // usage page lists the saved accounts, so it follows them too.
          followSignal('modelAccessChanged', () =>
            Effect.forEach(
              ['subscriptions', 'credentials', 'usage'] as const,
              (input) => changed(input),
              { discard: true },
            ),
          ),
        ],
        (follower) => Effect.forkChild(follower, { startImmediately: true }),
        { discard: true },
      ).pipe(Effect.andThen(Effect.never)),
    };
  },
);
