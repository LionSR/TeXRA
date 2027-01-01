// Third-party imports
import { Effect, type Scope } from 'effect';

// Local imports
import type { Session } from '@texra-ai/worldline';
import {
  type PresentationEventHandlers,
  presenterOn,
} from '@texra-ai/worldline/host';
import type { LogLevel, RunId } from '@texra-ai/worldline/schemas';
import {
  formatInstructionActionHint,
  instructionActions,
} from '@ui/copy/instructionActions';
import { shownFailureText } from '@ui/copy/modelAccess';

import { writeNdjsonStdout, writeTextStderr } from '../platform/logSinks';
import { createRunProgressRenderer } from './runProgressRenderer';
import type { CliContext } from '../platform/cliContext';

/**
 * Show `runId`'s progress until the scope closes, and answer what presents the
 * command's own notices until then.
 */
export const attachCliRuntimeHost = Effect.fn('attachCliRuntimeHost')(
  function* (
    context: CliContext,
    session: Session,
    runId: RunId,
  ): Effect.fn.Return<ReturnType<typeof presenterOn>, never, Scope.Scope> {
    let closed = false;
    const ndjson = context.outputFormat === 'ndjson';
    const runProgress = createRunProgressRenderer(context);

    /** One notice. NDJSON: a `kind: 'log'` record on the public wire. Text:
     *  `LEVEL message` on stderr, the shape of the CLI's config warnings. */
    const present = (
      level: LogLevel,
      message: string,
      fields: { readonly [key: string]: unknown } = {},
    ): void => {
      runProgress?.preserve();
      if (ndjson) writeNdjsonStdout({ kind: 'log', level, message, fields });
      else writeTextStderr(`${level.toUpperCase()} ${message}`);
    };
    const handlers: PresentationEventHandlers = {
      requestShowError: (payload) =>
        present('error', shownFailureText(payload)),
      requestShowInstruction: ({ key, message }) => {
        // The action hint is a text-mode affordance; NDJSON carries the
        // actions as a field, when there are any.
        const actions = instructionActions(key);
        const hint = ndjson ? '' : formatInstructionActionHint(actions);
        present('info', `${message}${hint}`, {
          key,
          ...(actions.length > 0 ? { actions } : {}),
        });
      },
    };
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
        runProgress?.clear();
      }),
    );
    if (runProgress) yield* runProgress.attach(session, runId);
    return presenterOn({
      emit: (event, payload) => {
        if (!closed) handlers[event](payload);
      },
    });
  },
);
