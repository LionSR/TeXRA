// The `model-access` slash contribution: `/key`, and `/login`, whose one form
// signs in and out, sets subscription preferences, adds keys, and, while no
// model is connected, is the chat's "Connect a model" panel.

import { Effect } from 'effect';

import {
  commitProviderKey,
  providerKeyRows,
} from '@texra/controllers/settingsView/providerKeyActions';

import {
  AccountAccessForm,
  type AccountAccessFormValue,
} from '../forms/AccountAccessForm';
import { ProviderApiKeyForm } from '../forms/ProviderApiKeyForm';
import { useAsyncResource } from '../forms/_shared/useAsyncListForm';
import { modelConnectionNeeded } from '../modelConnection';
import { setTransientNotice } from '../state/cliState';
import { tuiNotices } from '../hosts/tuiNotices';
import {
  applyCliModelAccessSelection,
  CLI_PLAN_SWITCH_PLACE,
  showCliAccountStatus,
} from './handlers/modelAccessCommands';
import {
  loginFromChat,
  loginWith,
  logoutFromChat,
  useAccountFromChat,
} from './handlers/loginCommands';
import { SIGN_IN_PROMPT, SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { bindSelection, reportFormError } from './formSelection';
import { openRegisteredCliSlashForm } from './slashForms';
import {
  useSlashContext,
  type SlashCommand,
  type SlashFormProps,
} from './slashRegistry';

type AccountAction = Exclude<AccountAccessFormValue, { kind: 'key' }>;

export function modelAccessContribution(): {
  readonly key: SlashCommand;
  readonly login: SlashCommand;
} {
  function AccountAccessFormAdapter(props: SlashFormProps): React.JSX.Element {
    const context = useSlashContext();
    const { config } = context.cliContext;
    const bound = bindSelection<AccountAction>(
      context,
      props,
      (value, _context, output) => {
        switch (value.kind) {
          case 'access':
            return applyCliModelAccessSelection(
              value.selection,
              context,
              output,
            );
          case 'login':
            return loginWith(value, context, output);
          case 'logout':
            return logoutFromChat(value.target, config, output);
          case 'use':
            return useAccountFromChat(value.target, value.account, output);
          default:
            return value satisfies never;
        }
      },
      {
        busyTitle: (value) => {
          switch (value.kind) {
            case 'access':
              return modelConnectionNeeded.get()
                ? 'Connecting your subscription'
                : 'Updating model access';
            case 'login':
              return SIGN_IN_PROMPT.inProgress(
                SUBSCRIPTION_AUTH_COPY[value.target].label,
              );
            case 'logout':
              return 'Signing out';
            case 'use':
              return 'Switching account';
            default:
              return value satisfies never;
          }
        },
      },
    );
    return (
      <AccountAccessForm
        availableRows={props.availableRows}
        connecting={modelConnectionNeeded.get()}
        onSelect={(value) => {
          if (value.kind !== 'key') {
            bound(value);
            return;
          }
          // The key form takes the slot this form leaves; closing first keeps
          // `takeActiveForm` from requeueing this form behind it.
          props.onDone();
          openRegisteredCliSlashForm(key);
        }}
        onCancel={() => props.onDone()}
      />
    );
  }

  function ProviderApiKeyFormAdapter(props: SlashFormProps): React.JSX.Element {
    const context = useSlashContext();
    // A failed status read is said in the transcript; the rows then read
    // "Status unavailable".
    const apiKeys = useAsyncResource({
      load: () => providerKeyRows(context.cliContext.config),
      onError: (error) => reportFormError(error),
    });
    return (
      <ProviderApiKeyForm
        availableRows={props.availableRows}
        status={apiKeys}
        // The shared key action posts the "key has been set" notice and a
        // coding plan's tip on every host.
        onSave={(provider, apiKey) =>
          commitProviderKey(tuiNotices, provider, apiKey, CLI_PLAN_SWITCH_PLACE)
        }
        onDone={props.onDone}
        onCancel={props.onDone}
      />
    );
  }

  const key: SlashCommand = {
    name: 'key',
    description: 'Add a provider API key with masked input',
    aliases: ['keys'],
    category: 'account',
    // A remainder never reaches the form: it could be the key itself,
    // so it is refused and dropped rather than pre-filled.
    handler: (remainder) =>
      Effect.sync(() => {
        if (remainder) {
          setTransientNotice(
            'For safety, `/key` does not accept a key as an argument. Enter it in the masked form.',
          );
        }
        openRegisteredCliSlashForm(key);
      }),
    formComponent: ProviderApiKeyFormAdapter,
    redactInput: true,
  };
  const login: SlashCommand = {
    name: 'login',
    description: 'Sign in or out, and choose subscriptions or API keys',
    category: 'account',
    // One form owns sign-in, sign-out, and subscription preferences, so
    // the typed command is not an accurate transcript row; outcomes are
    // written by the form's handlers.
    handler: (remainder, context) =>
      remainder.trim().toLowerCase() === 'status'
        ? showCliAccountStatus(context.cliContext.config)
        : loginFromChat(remainder, context),
    formComponent: AccountAccessFormAdapter,
  };
  return { key, login };
}
