import { Effect, Option, Predicate, Result } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';

import {
  formatResultCount,
  type RunId,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import { formatChatAsMarkdown } from '@texra/controllers/export/chatExport/markdown';
import { loadChatExportInput } from '@texra/controllers/export/loadChatExportInput';
import {
  traceHtml,
  type TraceUnavailable,
} from '@texra/controllers/export/standaloneTraceHtml';

import { EMPTY_TASK_LIST } from '@ui/copy/nestedRuns';
import { CliExitCode } from '../runtime/platform/exitCodes';
import { taskCommand } from '../runtime/resumeCommand';
import {
  formatCliHistoryDetailsText,
  taskNotFoundText,
  formatCliHistoryText,
  listCliHistoryEntries,
  readCliHistoryDetails,
  resolveTaskId,
  type CliHistoryConversation,
} from '../runtime/history';
import { historyConversation } from '../runtime/history/conversationFormat';
import { cliPlatform } from '../runtime/platform/initPlatform';
import {
  cliErrorMessage,
  writeErrorStderr,
  writeRawStdout,
} from '../runtime/platform/logSinks';

import { boolFlag, cliCommand, taskIdArgument } from './_helpers/cliCommand';
import {
  cliResult,
  emitCliResult,
  emitPagedCliResult,
} from '../runtime/platform/output';
import {
  CliUsageError,
  failUsage,
  type CliContext,
} from '../runtime/platform/cliContext';

const runHistoryList = Effect.fn('runHistoryList')(function* (
  limit: Option.Option<number>,
) {
  const stores = yield* cliPlatform;
  const entries = yield* listCliHistoryEntries(yield* stores.runSession);
  const visibleEntries = Option.isSome(limit)
    ? entries.slice(0, limit.value)
    : entries;

  yield* emitPagedCliResult(
    cliResult(
      'history-entry',
      visibleEntries,
      visibleEntries.length
        ? formatCliHistoryText(visibleEntries)
        : EMPTY_TASK_LIST.line,
    ),
  );
});

const runHistoryShow = Effect.fn('runHistoryShow')(function* (
  context: CliContext,
  id: RunId,
  scope: CliHistoryConversation['scope'],
) {
  const stores = yield* cliPlatform;
  const session = yield* stores.runSession;
  const details = yield* readCliHistoryDetails(
    session,
    stores.roots.storage,
    id,
  );
  if (!details) {
    return yield* failUsage(taskNotFoundText(id, context));
  }

  // A report takes the place of the preview in text. Structured output
  // always includes the conversation, and --full always needs it.
  const conversation =
    scope === 'preview' && context.outputFormat === 'text' && details.report
      ? null
      : historyConversation(yield* session.records(id).readConversation, scope);
  yield* emitCliResult(
    cliResult(
      'history-detail',
      { ...details, conversation },
      formatCliHistoryDetailsText(details, conversation),
    ),
  );
});

/**
 * Export a stored conversation to stdout as a standalone document.
 *
 * `md` uses the same input loader and formatter as the progress view, so
 * the CLI and the GUI render the same conversation identically. A run the
 * store does not list is not found, as `history show` says; one that exists
 * without the config and conversation an export needs has nothing to
 * export yet.
 *
 * `html` assembles the run's trace (`assembleTrace`, shared with the
 * progress-view "Export transcript" button) and embeds it into the
 * trace-viewer — the same faithful Progress View replay, not a separate
 * hand-written exporter. It writes one self-contained page to stdout (JS/CSS/
 * fonts all inlined, so `> out.html` opens correctly via `file://` with no
 * server).
 */
const runHistoryExport = Effect.fn('runHistoryExport')(function* (
  context: CliContext,
  id: RunId,
  format: 'html' | 'md',
) {
  const stores = yield* cliPlatform;
  const session = yield* stores.runSession;
  // Both formats read the run the same way, so one status reads one way.
  const unavailable = ({ status }: TraceUnavailable) =>
    failUsage(
      status === 'no_record'
        ? taskNotFoundText(id, context)
        : `Task ${id} has no saved conversation to export. Run \`${taskCommand(context, `history show ${id}`)}\` to inspect it.`,
    );
  if (format === 'md') {
    const input = yield* loadChatExportInput(id, session).pipe(
      Effect.catchTag('TraceUnavailable', unavailable),
    );
    writeRawStdout(formatChatAsMarkdown(input));
    return;
  }

  const page = yield* traceHtml(session, id, context.resourcesPath).pipe(
    Effect.catchTags({
      TraceUnavailable: unavailable,
      TraceViewerMissing: () =>
        failUsage(
          'HTML export template is missing from this CLI install. Reinstall @texra-ai/cli to restore it.',
        ),
      // Any other failure to read the bundle (EACCES, a transient I/O
      // error) is not "rebuild the CLI": it names the real cause.
      PlatformError: (error) =>
        failUsage(
          `history export: cannot read the trace-viewer bundle: ${cliErrorMessage(error)}`,
        ),
    }),
  );
  writeRawStdout(page.html);
});

const runHistoryDelete = Effect.fn('runHistoryDelete')(function* (
  context: CliContext,
  options: { target: RunId | 'all'; yes: boolean },
) {
  const stores = yield* cliPlatform;

  // `--all` is destructive and unrecoverable. Refuse it unless the caller
  // also passes `--yes`, and quote the count so the stakes are explicit.
  if (options.target === 'all' && !options.yes) {
    return yield* failUsage(
      `Refusing to delete every stored task in ${context.cwd}. Re-run with --yes to confirm.`,
    );
  }

  // A deletion that fails reports its error and exits Usage, the way
  // every other refusal on this command does; a defect reaches the crash
  // handler.
  const session = yield* stores.runSession;
  const deletion = yield* Effect.result(session.deleteRuns(options.target));
  if (Result.isFailure(deletion)) {
    writeErrorStderr(deletion.failure);
    return CliExitCode.Usage;
  }
  const { deleted, active, failed } = deletion.success;

  if (options.target === 'all') {
    const result = {
      deleted: 'all',
      count: deleted.length,
      active,
      failed: failed.map(({ runId, error }) => ({
        runId,
        message: toErrorMessage(error),
      })),
    };
    // The tasks it deleted, then the active ones it kept and the ones it
    // could not delete, when there are any.
    const text = [
      `Deleted ${formatResultCount(deleted.length, 'stored task')}.`,
      active.length > 0
        ? `Retained ${formatResultCount(active.length, 'active task')}.`
        : undefined,
      failed.length > 0
        ? `Failed to delete ${formatResultCount(failed.length, 'task')}.`
        : undefined,
    ]
      .filter(Predicate.isNotNullish)
      .join(' ');
    yield* emitCliResult(cliResult('history-delete', result, text));
    return failed.length > 0 ? CliExitCode.Usage : CliExitCode.Success;
  }

  const id = options.target;
  const [refused] = failed;
  if (refused) {
    writeErrorStderr(refused.error);
    return CliExitCode.Usage;
  }
  let status: 'deleted' | 'active' | 'not-found' = 'not-found';
  if (deleted.length > 0) status = 'deleted';
  else if (active.length > 0) status = 'active';

  // JSON/NDJSON consumers get the structured result (including
  // `status: 'not-found'`) so scripts can branch on it; text consumers get a stderr
  // error + Usage exit because the human-readable path can't render "not
  // found" usefully.
  if (context.outputFormat === 'text') {
    if (status === 'not-found') {
      return yield* failUsage(taskNotFoundText(id, context));
    }
    if (status === 'active') {
      return yield* failUsage(
        `Task ${id} is active in TeXRA and was not deleted.`,
      );
    }
  }

  yield* emitCliResult(
    cliResult(
      'history-delete',
      { deleted: 'one', id, status },
      status === 'deleted' ? `Deleted task ${id}.` : '',
    ),
  );
  return CliExitCode.Success;
});

const TASK_ID_ARG = taskIdArgument('texra history list');

/** The task `given` names in this project's store. */
const taskGiven = Effect.fn('taskGiven')(function* (given: string) {
  const stores = yield* cliPlatform;
  return yield* resolveTaskId(yield* stores.runSession, given);
});

// `texra history` on its own is `texra history list`: the group takes the
// listing's flags and runs it.
const historyList = {
  config: {
    limit: Flag.Int('limit').pipe(
      Flag.filter(
        (count) => count >= 1,
        (count) => `Expected at least 1 task, got ${count}`,
      ),
      Flag.withAlias('n'),
      Flag.withMetavar('count'),
      Flag.withDescription('Show at most this many tasks'),
      Flag.optional,
    ),
  },
  run: (_: CliContext, input: { readonly limit: Option.Option<number> }) =>
    runHistoryList(input.limit),
};

const historyShowCommand = cliCommand('show', {
  description: 'Show one stored task',
  config: {
    id: TASK_ID_ARG,
    full: boolFlag(
      'full',
      'Show the full stored conversation instead of only the final preview',
    ),
    export: Flag.Literals('export', ['html', 'md']).pipe(
      Flag.withDescription(
        'Export the run to stdout: html is a self-contained trace-viewer replay, md is the conversation as Markdown',
      ),
      Flag.optional,
    ),
  },
  run: Effect.fn('history.show')(function* (context, input) {
    const id = yield* taskGiven(input.id);
    const exportFormat = Option.getOrUndefined(input.export);
    if (exportFormat !== undefined)
      return yield* runHistoryExport(context, id, exportFormat);
    return yield* runHistoryShow(
      context,
      id,
      input.full ? 'transcript' : 'preview',
    );
  }),
});

const historyDeleteCommand = cliCommand('delete', {
  description: 'Delete stored tasks',
  config: {
    id: TASK_ID_ARG.pipe(Argument.optional),
    all: boolFlag('all', 'Delete all stored tasks (requires --yes to confirm)'),
    yes: boolFlag(
      'yes',
      'Confirm destructive deletes (required with --all; ignored otherwise)',
    ).pipe(Flag.withAlias('y')),
  },
  run: (context, input) => {
    const given = Option.getOrUndefined(input.id);
    if (!input.all && !given) {
      throw new CliUsageError({ message: 'Expected a task id, or --all.' });
    }
    // Deleting everything never rides on an argument that was meant to
    // name one task.
    if (input.all && given) {
      throw new CliUsageError({
        message: 'Give a task id or --all, not both.',
      });
    }
    return Effect.gen(function* () {
      const target = input.all || !given ? 'all' : yield* taskGiven(given);
      return yield* runHistoryDelete(context, { target, yes: input.yes });
    });
  },
});

export const historyCommand = cliCommand('history', {
  description: 'Inspect stored tasks',
  ...historyList,
}).pipe(
  Command.withSubcommands([
    cliCommand('list', { description: 'List stored tasks', ...historyList }),
    historyShowCommand,
    historyDeleteCommand,
  ]),
);
