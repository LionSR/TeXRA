/**
 * The run's follow-up input: the `followup.queued` rows that have no
 * `followup.consumed` (the session publisher's pending set), the blocking
 * wait and the non-blocking probe, and `consume`, which delivers the items
 * still pending. It commits their `followup.consumed` rows with the user
 * message they become, and, when the batch starts a turn, `run.position
 * turn.ready`, in one batch of the run's cell. A crash before that commit
 * leaves the rows queued, so the next consumer delivers them again; after
 * it, nothing re-delivers them.
 *
 * One batch enters the conversation as one user message. Its parts keep
 * the queued items in order. A later batch can follow an unanswered user
 * message when the run resumes before the model has replied.
 *
 * The run's conversation opens its own reader (`claimFollowUps`, from its
 * own `AgentRun`); it is never a context service. A child's launch opens in
 * its parent's tool-call fiber, so a context service would hand the child
 * its parent's input.
 */
import {
  Array as Arr,
  Clock,
  Effect,
  type FileSystem,
  ScopedRef,
} from 'effect';

import { wakeNoteOf, wakeNoteText } from '@agent/followUp/followUpMessages';
import {
  type FollowUpBatch,
  FollowUpReader,
} from '@agent/followUp/FollowUpReader';
import { withMessageSource } from '@shared/transcript/conversationFormat';
import { logFollowUps } from '@agent/trace/traceLogs';
import {
  ACTIVATED_SKILLS_MAX,
  type MediaAttachmentKind,
  type StoredInputPart,
} from '@shared/schemas';
import { consumedRow, isInstruction } from '@shared/session/runFacts';
import type { QueuedFollowUp } from '@shared/session/runRows';
import type { RunHistoryDraft, RunState } from '@shared/session/runState';
import type { StateReadFailed } from '@shared/config/settings';
import {
  SessionLog,
  type CellError,
  type RunCell,
} from '@shared/session/runHistory';
import { followUpDisplay } from '@shared/subagentFollowup';
import { formatDelivery } from './deliveryEnvelope';
import { ModelAccess } from './modelAccess/ModelAccess';
import type { RunControls } from './runs';
import { skippedMediaPart, storedMediaParts } from './run/mediaInput';
import type { InputPart } from '@texra-ai/llm';
import { appendRow, positionRow } from './loop/rows';
import { hooksOf } from './loop/hooks';
import { resolveActivations } from './loop/step';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { AgentRunShape } from './run/AgentRun';
import type { SessionServices } from './rootLaunch';

/** How one batch commits. */
interface ConsumeOptions {
  /** Rows committed before the batch's: a turn's end and a child's
   *  delivery, so one batch carries the boundary and the next input. */
  readonly rows?: readonly RunHistoryDraft[];
  /** Whether a batch with a message starts a turn (`run.position
   *  turn.ready`, the default) or joins the one running (delivery at the
   *  next request, `false`). */
  readonly position?: boolean;
}

/** `run`'s own reader, for the enclosing scope, and the one way its
 *  batches leave the queue. */
export const claimFollowUps = Effect.fn('FollowUps.claim')(function* (
  run: AgentRunShape,
) {
  const { runId, logger } = run;
  const log = yield* SessionLog;

  /** Keep each item's text, media and badges together until the reader
   *  knows which messages it can still deliver. Render a child's
   *  delivery here, once, as the envelope the model
   *  reads (`formatDelivery`), and a note the run wrote to itself as its
   *  own (`wakeNoteText`). The media is the row's by address; a PDF for
   *  a model that takes images but no PDF is sent as its pages, as an
   *  opening message's is. A medium the model does not take, or one whose
   *  pages cannot be rendered, is a text part saying so
   *  (`skippedMediaPart`): the model is told, in the row that carries the
   *  message. */
  const prepareMessages = Effect.fn('FollowUps.prepareMessages')(function* (
    followUps: readonly QueuedFollowUp[],
  ) {
    const bound = yield* ScopedRef.get(run.model);
    const messages = [];
    const now = yield* Clock.currentTimeMillis;
    // The batch's media bytes, held by address: read once, for the checks
    // that ask them and the pages of a PDF.
    const blobs = yield* log.blobs(
      followUps.flatMap(({ content }) =>
        'delivery' in content
          ? []
          : (content.media ?? []).map(({ digest }) => digest),
      ),
    );
    for (const row of followUps) {
      const parts: (InputPart | StoredInputPart)[] = [];
      const kinds: MediaAttachmentKind[] = [];
      messages.push({ row, parts, kinds });
      const { content } = row;
      if ('delivery' in content) {
        parts.push({ kind: 'text', text: formatDelivery(content.delivery) });
        continue;
      }
      const note = wakeNoteOf(row);
      parts.push({
        kind: 'text',
        text:
          content.from.kind === 'user'
            ? withMessageSource(content.text, content.from.source)
            : note === undefined
              ? content.text
              : wakeNoteText(note, now),
      });
      for (const media of content.media ?? []) {
        const sent = yield* storedMediaParts(media, blobs(media.digest), bound);
        if ('notSent' in sent)
          parts.push(skippedMediaPart(media.name, sent.notSent));
        else {
          parts.push(...sent.parts);
          if (sent.kind !== undefined) kinds.push(sent.kind);
        }
      }
    }
    return messages;
  });

  /** Prepare media, hook context and skill activations once, outside the
   *  write transaction. A message can be taken back meanwhile. */
  const consume = Effect.fn('FollowUps.consume')(function* (
    cell: RunCell,
    batch: FollowUpBatch,
    options: ConsumeOptions = {},
  ): Effect.fn.Return<
    RunState,
    CellError | StateReadFailed,
    FileSystem.FileSystem | ChildProcessSpawner | SessionServices
  > {
    const state = yield* cell.current;
    const followUps = batch.kind === 'followUps' ? batch.followUps : [];
    let messages =
      batch.kind === 'synthetic' ? [] : yield* prepareMessages(followUps);
    // Each message the user typed runs the step's UserPromptSubmit hooks,
    // whose context joins the turn while that message does.
    const hooked = new Map<QueuedFollowUp, readonly InputPart[]>();
    for (const row of followUps) {
      const { content } = row;
      if (content.from.kind === 'user' && !('delivery' in content))
        hooked.set(
          row,
          yield* (yield* hooksOf(run)).prompt(followUpDisplay(content)),
        );
    }
    // A skill the user activated, and the run's current step resolves,
    // joins the run's recorded activations by name, the latest
    // `ACTIVATED_SKILLS_MAX` kept; each step resolves them again.
    const skillsOf = ({ content }: QueuedFollowUp) =>
      isInstruction(content) ? (content.skills ?? []) : [];
    const resolved = yield* resolveActivations(
      run,
      followUps.flatMap(skillsOf),
    );
    const current = state.input.activated ?? [];
    const rows = (): readonly RunHistoryDraft[] => {
      const before = options.rows ?? [];
      if (batch.kind === 'followUps' && messages.length === 0) return before;
      const content =
        batch.kind === 'synthetic'
          ? [{ kind: 'text' as const, text: batch.text }]
          : [
              ...messages.flatMap(({ parts }) => parts),
              ...messages.flatMap(({ row }) => hooked.get(row) ?? []),
            ];
      const asked = messages.flatMap(({ row }) => skillsOf(row));
      const found = resolved.filter((name) => asked.includes(name));
      const input = found.some((name) => !current.includes(name))
        ? {
            activated: [
              ...new Set([...Arr.difference(current, found), ...found]),
            ].slice(-ACTIVATED_SKILLS_MAX),
          }
        : {};
      return [
        ...before,
        ...messages.map(({ row }) =>
          consumedRow(runId, row.followUpId, 'turn'),
        ),
        appendRow(runId, [{ role: 'user', content }], { input }),
        ...(options.position === false
          ? []
          : [positionRow(runId, state, 'turn.ready')]),
      ];
    };
    // A person or a background call can remove a message after selection.
    // Intersect with the inbox at commit so a later send stays for the next
    // read and the message, consumed rows and trace all name the same items.
    const selected = rows();
    const committed = yield* cell.append(
      batch.kind === 'followUps'
        ? Effect.gen(function* () {
            if (log.now() === batch.from) return selected;
            const inbox = yield* log.inbox(runId);
            const pending = new Set(inbox.followUps.map((row) => row.commit));
            messages = messages.filter(({ row }) => pending.has(row.commit));
            return messages.length === followUps.length ? selected : rows();
          })
        : selected,
    );
    logFollowUps(
      logger,
      messages.map(({ row }) => row),
      messages.map(({ kinds }) => kinds),
    );
    return committed;
  });

  // A request can reach the reader as soon as the activation is returned,
  // even when a child is still waiting for its turn to run.
  const reader = new FollowUpReader(runId, log);
  const access = yield* ModelAccess;
  const controls: RunControls = {
    modelSwitchDisabledReason: (model) =>
      Effect.map(
        access.switchRejection(model, ScopedRef.getUnsafe(run.model)),
        (refused) => refused ?? undefined,
      ),
    switchModel: (model) => reader.switchModel(model),
    compact: () => reader.compact(),
  };
  return { reader, consume, controls };
});
