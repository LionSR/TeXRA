/**
 * `texra tasks`: the TeXRA service's tasks, from any terminal. Every
 * subcommand is a client of the one service (started on demand): it lists
 * the tasks of every project, starts one in the service, attaches to one
 * live, sends it a follow-up, or stops it. The service owns every task it
 * runs, so a task outlives the terminal that started it.
 */
import { Effect, Option, Schema } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';

import {
  AgentConfigSchema,
  type AgentConfigPayload,
  type RequestError,
  collapseWhitespace,
} from '@texra-ai/worldline/schemas';
import type { ProjectRun } from '@texra-ai/worldline';
import {
  linkedClient,
  requestOnService,
  type ServiceClient,
} from '@texra/controllers/server/client';
import { EMPTY_TASK_LIST } from '@ui/copy/nestedRuns';
import { continuesLabel } from '@ui/copy/queuedMessages';
import { requestErrorText } from '@ui/copy/requestErrors';
import { runStatusLabel } from '@ui/copy/runStatus';

import { entryAgent } from '@texra/agent/entryAgent';
import { taskFromMatches } from '../runtime/history';
import { CliUsageError, launchApproval } from '../runtime/platform/cliContext';
import { CliExitCode } from '../runtime/platform/exitCodes';
import { cliPlatform } from '../runtime/platform/initPlatform';
import {
  getStdoutColumns,
  writeTextStderr,
} from '../runtime/platform/logSinks';
import { cliAgent, selectCliRunModel } from '../runtime/models/launchDefaults';
import { attachTask } from '../runtime/headless/taskAttach';
import { runOutcomeExitCode } from '../runtime/headless/terminalStatus';
import { safeTerminalText } from '../runtime/terminal/terminalText';

import {
  AGENT_CONFIG,
  APPROVAL_POLICY_CONFIG,
  cliCommand,
  modelFlag,
  taskIdArgument,
} from './_helpers/cliCommand';
import { cliResult, emitCliResult } from '../runtime/platform/output';
import type { RuntimeCommand } from '@texra-ai/worldline/schemas';

/** The text width an attach lays rows out at when stdout is not a terminal,
 *  so a saved transcript does not depend on who saved it. */
const PIPED_COLUMNS = 100;

const TASK_ID_ARG = taskIdArgument('texra tasks list');

/** The task `id` names among every task the service holds: its full id,
 *  or a prefix only one task has. Naming none or several is a usage
 *  error. */
const taskNamed = Effect.fn('cli.taskNamed')(function* (
  client: ServiceClient,
  id: string,
) {
  const matches = id === '' ? [] : yield* client['tasks.list']({ prefix: id });
  const task = yield* taskFromMatches(matches, id, (entry) => entry.runId);
  if (task) return task;
  return yield* new CliUsageError({
    message: `Task not found: ${id}. Run \`texra tasks list\` to see tasks.`,
  });
});

/** The service's client, through the platform's link; a command that
 *  holds none fails with why. */
const serviceClient = cliPlatform.pipe(
  Effect.flatMap(({ service }) => Effect.fromResult(service)),
  Effect.flatMap(linkedClient),
);

/** One request to the task `id` names, refused as a usage error. */
function requestTask<R extends RuntimeCommand>(
  id: string,
  request: (task: ProjectRun) => R,
) {
  return Effect.gen(function* () {
    const client = yield* serviceClient;
    const task = yield* taskNamed(client, id);
    const outcome = yield* requestOnService(
      client,
      task.workspace,
      request(task),
    ).pipe(
      Effect.catchIf(
        (error): error is RequestError => error._tag !== 'RpcClientError',
        (error) =>
          Effect.fail(new CliUsageError({ message: requestErrorText(error) })),
      ),
    );
    return { task, outcome };
  }).pipe(Effect.scoped);
}

function taskLine(task: ProjectRun): string {
  const live = task.live ? '*' : ' ';
  // A title is a model's or a person's text: one line of it, no control
  // characters, as `texra history` prints a run's title.
  const label = collapseWhitespace(safeTerminalText(task.label));
  // After the project, so the columns a script reads never shift.
  const due = continuesLabel(task.continuesAt);
  return `${live} ${task.runId}  ${runStatusLabel(task.statusKey).padEnd(12)} ${label}  (${task.workspace})${due ? `  ${due}` : ''}`;
}

const listCommand = cliCommand('list', {
  description:
    'List the tasks of every project, newest first (* = open in the TeXRA service)',
  config: {},
  platform: { startsService: true },
  catchExitCode: CliExitCode.AgentError,
  run: Effect.fn('run')(function* () {
    const client = yield* serviceClient;
    const tasks = yield* client['tasks.list']({});
    yield* emitCliResult(
      cliResult(
        'task',
        tasks,
        tasks.length
          ? tasks.map(taskLine).join('\n')
          : `${EMPTY_TASK_LIST.title}. \`texra tasks start --instruction …\` starts one.`,
      ),
    );
  }, Effect.scoped),
});

const attachCommand = cliCommand('attach', {
  description:
    'Follow a task live until it ends; Ctrl-C detaches and leaves it running',
  config: { id: TASK_ID_ARG },
  platform: { startsService: true },
  catchExitCode: CliExitCode.AgentError,
  run: (context, input) => {
    // A live transcript has no single JSON document to print.
    if (context.outputFormat === 'json')
      throw new CliUsageError({
        message:
          '`texra tasks attach` prints text or NDJSON (`--output-format ndjson`), not JSON.',
      });
    return Effect.gen(function* () {
      const client = yield* serviceClient;
      const task = yield* taskNamed(client, input.id);
      const outcome = yield* attachTask(client, task, {
        format: context.outputFormat === 'ndjson' ? 'ndjson' : 'text',
        columns: context.stdoutIsTty
          ? (getStdoutColumns() ?? PIPED_COLUMNS)
          : PIPED_COLUMNS,
        color: context.stdoutColorEnabled,
      });
      if (outcome !== null) return runOutcomeExitCode(outcome);
      writeTextStderr(
        `Task ${task.runId} stopped unexpectedly. Resume it with \`texra tasks send ${task.runId} "<message>"\`.`,
      );
      return CliExitCode.AgentError;
    }).pipe(Effect.scoped);
  },
});

const startCommand = cliCommand('start', {
  description: 'Start a task in the TeXRA service and print its id',
  config: {
    ...APPROVAL_POLICY_CONFIG,
    ...AGENT_CONFIG,
    instruction: Flag.String('instruction').pipe(
      Flag.withDescription('What the assistant should do'),
    ),
    model: modelFlag('Model for the task'),
  },
  platform: { startsService: true },
  catchExitCode: CliExitCode.AgentError,
  run: Effect.fn('tasks.run')(function* (context, input) {
    const instruction = input.instruction.trim();
    if (!instruction)
      return yield* new CliUsageError({
        message: '--instruction must not be empty.',
      });
    const modelOverride = Option.getOrUndefined(input.model);
    const agent = (yield* cliAgent(Option.getOrUndefined(input.agent)))?.launch(
      modelOverride,
    );
    const services = yield* cliPlatform;
    // A task starts in the service only: a command that holds none fails
    // with why.
    yield* Effect.fromResult(services.service);
    // The task runs in the service under the project's persisted policy,
    // with what this command asked for riding the launch
    // (`launchApproval`).
    const requested = context.requestedApprovalPolicy;
    const model =
      agent?.model ??
      (yield* selectCliRunModel(
        context,
        modelOverride,
        'chat',
        services.roots,
      ));
    const payload: AgentConfigPayload = {
      ...(agent?.chat ?? entryAgent()),
      model,
      inputFiles: [],
      contextFiles: [],
      // As typed: the service keeps a task open for `texra tasks send`,
      // so `texra run`'s "this run exits" guidance would be false here.
      instruction,
      workingDirectory: context.cwd,
    };
    const config =
      yield* Schema.decodeUnknownEffect(AgentConfigSchema)(payload);
    // Started through the project's session in the service, as a window
    // starts one; this terminal's provider keys go with it.
    const session = yield* services.runSession;
    const { runId } = yield* session.start({
      config,
      approval: launchApproval(requested),
      externalAgent: agent?.externalAgent,
    });
    yield* emitCliResult(
      cliResult('task', { runId, workspace: context.cwd }, runId),
    );
  }),
});

const sendCommand = cliCommand('send', {
  description: 'Send a running task a follow-up',
  config: {
    id: TASK_ID_ARG,
    text: Argument.String('text').pipe(
      Argument.withDescription('The follow-up message'),
    ),
  },
  platform: { startsService: true },
  catchExitCode: CliExitCode.AgentError,
  run: (_, input) =>
    requestTask(input.id, ({ runId, historyId, createdAt }) => ({
      kind: 'followUp.send',
      runId,
      target: { historyId, createdAt },
      text: input.text,
    })).pipe(
      Effect.flatMap(({ task, outcome }) => {
        const { status } = outcome;
        return emitCliResult(
          cliResult(
            'task',
            { runId: task.runId, status },
            `Follow-up ${status} for ${task.runId}.`,
          ),
        );
      }),
    ),
});

const stopCommand = cliCommand('stop', {
  description: 'Stop a running task; it can be resumed later',
  config: { id: TASK_ID_ARG },
  platform: { startsService: true },
  catchExitCode: CliExitCode.AgentError,
  run: (_, input) =>
    requestTask(input.id, ({ runId, historyId, createdAt }) => ({
      kind: 'run.stop',
      runId,
      target: { historyId, createdAt },
      reason: 'user',
    })).pipe(
      Effect.flatMap(({ task }) =>
        emitCliResult(
          cliResult(
            'task',
            { runId: task.runId, stopped: true },
            `Stopped ${task.runId}.`,
          ),
        ),
      ),
    ),
});

export const tasksCommand = Command.make('tasks').pipe(
  Command.withDescription(
    'List, start, follow and steer the tasks the TeXRA service runs for every window',
  ),
  Command.withSubcommands([
    listCommand,
    startCommand,
    attachCommand,
    sendCommand,
    stopCommand,
  ]),
);
