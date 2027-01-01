// Third-party imports
import { Effect, type Scope } from 'effect';

// Local imports
import type {
  Session,
  RuntimePresentationEvent,
  RuntimePresentationEventPayloads,
} from '@texra-ai/worldline';
import type { PresentationEventHandlers } from '@texra-ai/worldline/host';
import type { LogLevel, RunId } from '@texra-ai/worldline/schemas';
import {
  formatInstructionActionHint,
  instructionActions,
} from '@ui/copy/instructionActions';
import { shownFailureText } from '@ui/copy/modelAccess';

import { writeNdjsonStdout, writeTextStderr } from '../platform/logSinks';
import { createRunProgressRenderer } from './runProgressRenderer';
import type { CliContext } from '../platform/cliContext';

type Emit = <K extends RuntimePresentationEvent>(
  event: K,
  payload: RuntimePresentationEventPayloads[K],
) => void;

/**
 * Show `runId`'s progress and the session's notices until the scope closes;
 * answers the emit the notices go through. It answers no request: a question,
 * which only a person answers, is denied as it opens, and the operator reads
 * the reason the session logs as a warning on stderr, in either output format,
 * as well as in the tool result the model reads.
 */
export const attachCliRuntimeHost = Effect.fn('attachCliRuntimeHost')(
  function* (
    context: CliContext,
    session: Session,
    runId: RunId,
  ): Effect.fn.Return<Emit, never, Scope.Scope> {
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
    const emit: Emit = (event, payload) => {
      if (!closed) handlers[event](payload);
    };

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        closed = true;
        runProgress?.clear();
      }),
    );
    if (runProgress) yield* runProgress.attach(session, runId);
    yield* session.attach({ emit, questionsUnavailable: true });
    return emit;
  },
);
