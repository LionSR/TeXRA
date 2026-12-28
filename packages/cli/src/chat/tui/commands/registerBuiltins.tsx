// The built-in slash commands, built once per chat. A command's form and its
// handler both act over the chat's slash context.

import { Effect } from 'effect';

import {
  runViewOf,
  type RunId,
  runBypasses,
} from '@texra-ai/worldline/schemas';
import { resolveTaskId } from '@cli/runtime/history';
import { CliUsageError } from '@cli/runtime/platform/cliContext';
import type { ConnectService } from '../state/attachedTask';
import { RUN_GRANT_ORDER } from '@ui/copy/delegationApproval';

import { PLUGINS_PAGE } from '@ui/copy/plugins';
import {
  installPluginsFrom,
  parsePluginInstall,
} from '@texra/controllers/settingsView/settingsPluginCommands';
import { PLUGINS_TUI } from './pluginsCopy';
import {
  ApprovalPolicyForm,
  type ApprovalFormValue,
} from '../forms/ApprovalPolicyForm';
import { CliConfigForm } from '../forms/CliConfigForm';
import { ModelListForm } from '../forms/ModelListForm';
import { PluginsListForm } from '../forms/PluginsListForm';
import { ResumeListForm } from '../forms/ResumeListForm';
import { TasksForm } from '../forms/TasksForm';
import { SkillsListForm } from '../forms/SkillsListForm';
import { selectedRunId } from '../state/cliState';
import { listing } from '../state/sessionView';
import { appendLocalNotice } from '../state/transcript';
import {
  applyCliModelPick,
  applyCliModelSelection,
  chatPickerModels,
  currentChatModel,
} from './handlers/modelCommands';
import {
  applyCliApprovalPolicySelection,
  revokeCliRunGrant,
} from './handlers/approvalCommand';
import {
  type SlashCommandContext,
  type SlashCommandEffect,
} from './handlers/slashContext';
import {
  resumeInterruptedTasks,
  sessionContributions,
  showCliSessionStatus,
  showCliSlashCommandHelp,
} from './handlers/sessionCommands';
import {
  bindSelection,
  reportFormError,
  type FormAction,
} from './formSelection';
import {
  slashCommands,
  useSlashContext,
  type SlashCommand,
  type SlashCommands,
  type SlashFormProps,
} from './slashRegistry';
import { modelAccessContribution } from './modelAccessContribution';

/** The built-in slash commands, with the form the chat opens itself:
 *  `/login` (the "Connect a model" panel). */
export interface BuiltinSlashCommands extends SlashCommands {
  readonly login: SlashCommand;
}

/** Build the built-in slash commands. Each form reads the chat's slash
 *  context, as each handler is given it. */
export function builtinSlashCommands(options: {
  /** The TeXRA service's client (`/tasks`), through the chat's link; absent
   *  where the chat holds none, and `/tasks` with it. */
  readonly connectService?: ConnectService;
}): BuiltinSlashCommands {
  function ApprovalPolicyFormAdapter(props: SlashFormProps): React.JSX.Element {
    const context = useSlashContext();
    const current = context.getApprovalPolicy();
    // The grants of the run the status bar describes, offered for revoking
    // only while that run's `actions` takes a grant (the gate `policy.set`
    // is refused by).
    const run = runViewOf(listing.get(), selectedRunId.get());
    const runId = run?.actions.includes('grant') === true ? run.id : undefined;
    const bypasses =
      runId === undefined ? undefined : runBypasses(listing.get(), runId);
    const grants = RUN_GRANT_ORDER.filter((kind) => bypasses?.[kind] === true);
    return (
      <ApprovalPolicyForm
        availableRows={props.availableRows}
        currentPolicy={current}
        grants={grants}
        onSelect={bindSelection<ApprovalFormValue>(
          context,
          props,
          (value) => {
            switch (value) {
              case 'bash':
              case 'toolEdit':
              case 'all':
                return runId === undefined
                  ? Effect.void
                  : revokeCliRunGrant(context.runSession, runId, value);
              case 'ask':
              case 'yolo':
                return applyCliApprovalPolicySelection(value, context);
              default:
                return value satisfies never;
            }
          },
          'beforeAction',
        )}
        onCancel={() => props.onDone()}
      />
    );
  }

  function ModelListFormAdapter(props: SlashFormProps): React.JSX.Element {
    const context = useSlashContext();
    return (
      <ModelListForm
        currentModel={currentChatModel(context.session)}
        availableRows={props.availableRows}
        selectable={context.session.canSelectModel()}
        load={() => chatPickerModels(context)}
        onSelect={bindSelection(context, props, applyCliModelPick)}
        onClose={() => props.onDone()}
      />
    );
  }

  // The plain list pickers differ only by their form and their selection
  // action.
  function makeSelectFormAdapter<T>(
    Form: React.ComponentType<{
      readonly context: SlashCommandContext;
      readonly availableRows: number;
      readonly onSelect: (value: T) => void;
      readonly onClose: () => void;
    }>,
    action: FormAction<T>,
  ): React.ComponentType<SlashFormProps> {
    return (props) => {
      const context = useSlashContext();
      return (
        <Form
          context={context}
          availableRows={props.availableRows}
          onSelect={bindSelection(context, props, action, 'beforeAction')}
          onClose={() => props.onDone()}
        />
      );
    };
  }

  const ResumeListFormAdapter = makeSelectFormAdapter<RunId>(
    ({ context, ...formProps }) => (
      <ResumeListForm session={context.runSession} {...formProps} />
    ),
    (id, context) => context.inOrder(context.resumeRun(id)),
  );
  const connectService = options.connectService;
  const TasksFormAdapter = connectService
    ? (props: SlashFormProps): React.JSX.Element => (
        <TasksForm
          connect={connectService}
          availableRows={props.availableRows}
          onClose={() => props.onDone()}
        />
      )
    : undefined;
  const SkillsListFormAdapter = makeSelectFormAdapter<string>(
    ({ context, ...formProps }) => <SkillsListForm {...formProps} />,
    (selection, context) => Effect.sync(() => context.activateSkill(selection)),
  );

  /** A failed write of a form that stays open: the typed line, then why. */
  const writeErrorReporter =
    (props: SlashFormProps) =>
    (error: unknown): void => {
      props.onPersist();
      reportFormError(error);
    };

  const PluginsListFormAdapter = (props: SlashFormProps): React.JSX.Element => (
    <PluginsListForm
      availableRows={props.availableRows}
      onClose={() => props.onDone()}
      onError={writeErrorReporter(props)}
    />
  );

  /** `/plugins add <source>`: the install `texra plugin install` runs; the
   *  plugin stays off until it is switched on and trusted in `/plugins`. */
  const addPlugin: (
    remainder: string,
    context: SlashCommandContext,
  ) => SlashCommandEffect = Effect.fn('addPlugin')(function* (
    remainder: string,
    context: SlashCommandContext,
  ) {
    const [, verb, rest] = /^(\S+)\s+(.+)$/.exec(remainder.trim()) ?? [];
    const request = parsePluginInstall(rest ?? '');
    if (verb?.toLowerCase() !== 'add' || request === undefined)
      return yield* new CliUsageError({ message: PLUGINS_TUI.addUsage });
    const added = yield* installPluginsFrom(request, context.runSession.roots);
    appendLocalNotice(
      PLUGINS_PAGE.added(
        added.map(({ name }) => name),
        'in /plugins',
      ),
    );
  });

  const ConfigFormAdapter = (props: SlashFormProps): React.JSX.Element => (
    <CliConfigForm
      availableRows={props.availableRows}
      onClose={() => props.onDone()}
      onError={writeErrorReporter(props)}
    />
  );

  const model: SlashCommand = {
    name: 'model',
    description: 'Choose the model and reasoning level for this chat',
    category: 'configuration',
    echo: true,
    handler: applyCliModelSelection,
    formComponent: ModelListFormAdapter,
  };
  const modelAccess = modelAccessContribution();

  // The commands' order is the palette's and `/help`'s order.
  const commands = slashCommands([
    {
      name: 'help',
      description: 'Show available slash commands',
      category: 'session',
      echo: true,
      handler: (_remainder, context) =>
        Effect.sync(() => showCliSlashCommandHelp(context.commands)),
    },
    {
      name: 'clear',
      description: 'Start a new task',
      category: 'session',
      echo: true,
      handler: (_remainder, context) =>
        context.inOrder(
          Effect.sync(() => {
            context.resetSession();
          }),
        ),
    },
    model,
    modelAccess.key,
    modelAccess.login,
    {
      name: 'approval',
      description: 'Set the approval policy',
      category: 'configuration',
      echo: true,
      handler: applyCliApprovalPolicySelection,
      formComponent: ApprovalPolicyFormAdapter,
    },
    {
      name: 'status',
      description: 'Show task details and cost',
      category: 'session',
      echo: true,
      handler: (_remainder, context) => showCliSessionStatus(context),
    },
    {
      name: 'resume',
      description:
        'Continue an earlier task of this project here (or `/resume all`)',
      category: 'session',
      echo: true,
      handler: Effect.fn('handler')(function* (remainder, context) {
        if (remainder.trim() === 'all')
          return yield* resumeInterruptedTasks(context.resumeTask);
        const id = yield* resolveTaskId(context.runSession, remainder.trim());
        yield* context.inOrder(context.resumeRun(id));
      }),
      formComponent: ResumeListFormAdapter,
    },
    ...(TasksFormAdapter
      ? [
          {
            name: 'tasks',
            description: 'Watch or message a task running in any project',
            category: 'session' as const,
            formComponent: TasksFormAdapter,
          },
        ]
      : []),
    {
      name: 'plugins',
      description: 'Switch plugins on or off, or add one',
      category: 'configuration',
      echo: true,
      handler: addPlugin,
      formComponent: PluginsListFormAdapter,
    },
    {
      name: 'skills',
      description: 'List skills or activate one',
      category: 'configuration',
      formComponent: SkillsListFormAdapter,
    },
    {
      name: 'config',
      description: 'Change settings, API keys and the models /model lists',
      category: 'configuration',
      formComponent: ConfigFormAdapter,
    },
    ...sessionContributions(),
  ]);
  return { ...commands, login: modelAccess.login };
}
