// The built-in slash commands, built once per chat. A command's form and its
// handler both act over the chat's slash context.

import { Effect } from 'effect';

import type { RunId } from '@texra-ai/worldline/schemas';
import { resolveTaskId } from '@cli/runtime/history';
import { CliUsageError } from '@cli/runtime/platform/cliContext';
import type { ConnectService } from '../state/attachedTask';

import { PLUGINS_PAGE } from '@ui/copy/plugins';
import {
  installPluginsFrom,
  parsePluginInstall,
} from '@texra/controllers/settingsView/settingsPluginCommands';
import { PLUGINS_TUI } from './pluginsCopy';
import type { WritingFormProps } from '../forms/_shared/ListForm';
import { CliConfigForm } from '../forms/CliConfigForm';
import { ModelListForm } from '../forms/ModelListForm';
import { PluginsListForm } from '../forms/PluginsListForm';
import { ResumeListForm } from '../forms/ResumeListForm';
import { TasksForm } from '../forms/TasksForm';
import { SkillsListForm } from '../forms/SkillsListForm';
import { appendLocalNotice } from '../state/transcript';
import {
  applyCliModelPick,
  type CliModelPick,
  applyCliModelSelection,
  chatPickerModels,
  currentChatModel,
} from './handlers/modelCommands';
import {
  type SlashCommandContext,
  type SlashCommandEffect,
} from './handlers/slashContext';
import {
  resumeInterruptedTasks,
  sessionCommands,
  showCliSessionStatus,
  showCliSlashCommandHelp,
} from './handlers/sessionCommands';
import { bindSelection, reportFormError } from './formSelection';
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
  function ModelListFormAdapter(props: SlashFormProps): React.JSX.Element {
    const context = useSlashContext();
    return (
      <ModelListForm
        currentModel={currentChatModel(context.session)}
        availableRows={props.availableRows}
        selectable={context.session.canSelectModel()}
        load={() => chatPickerModels(context)}
        onSelect={bindSelection(context, props, 'after', (pick: CliModelPick) =>
          applyCliModelPick(pick, context),
        )}
        onClose={props.onDone}
      />
    );
  }

  function ResumeListFormAdapter(props: SlashFormProps): React.JSX.Element {
    const context = useSlashContext();
    return (
      <ResumeListForm
        session={context.runSession}
        availableRows={props.availableRows}
        onSelect={bindSelection(context, props, 'before', (id: RunId) =>
          context.inOrder(context.resumeRun(id)),
        )}
        onClose={props.onDone}
      />
    );
  }

  function SkillsListFormAdapter(props: SlashFormProps): React.JSX.Element {
    const context = useSlashContext();
    return (
      <SkillsListForm
        availableRows={props.availableRows}
        onSelect={bindSelection(context, props, 'before', (name: string) =>
          Effect.sync(() => context.activateSkill(name)),
        )}
        onClose={props.onDone}
      />
    );
  }

  const { connectService } = options;
  const TasksFormAdapter =
    connectService &&
    ((props: SlashFormProps): React.JSX.Element => (
      <TasksForm
        connect={connectService}
        availableRows={props.availableRows}
        onClose={props.onDone}
      />
    ));

  /** A form that stays open over its writes: a failed one says the typed
   *  line, then why. */
  const writingForm =
    (Form: React.ComponentType<WritingFormProps>) =>
    (props: SlashFormProps): React.JSX.Element => (
      <Form
        availableRows={props.availableRows}
        onClose={props.onDone}
        onError={(error) => {
          props.onPersist();
          reportFormError(error);
        }}
      />
    );

  /** `/plugins add <source>`: the install `texra plugin install` runs. */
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
    appendLocalNotice(PLUGINS_PAGE.added(added));
  });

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
      formComponent: writingForm(PluginsListForm),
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
      formComponent: writingForm(CliConfigForm),
    },
    ...sessionCommands(),
  ]);
  return { ...commands, login: modelAccess.login };
}
