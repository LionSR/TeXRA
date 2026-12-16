/**
 * Notices from the terminal (a model fallback, a skill activation, a slash
 * command) belong to the conversation at the transcript position where
 * they were written. They are not events in the stored session.
 */

import { useMemo } from 'react';
import { computed } from '@lit-labs/signals';
import { Cause, Chunk, Effect } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  transcriptTail,
  stageChildIds,
  transcriptText,
} from '@texra-ai/worldline/transcript';
import {
  isWorking,
  transcriptOf,
  runViewOf,
  toErrorMessage,
  type RequestError,
} from '@texra-ai/worldline/schemas';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { requestErrorText } from '@ui/copy/requestErrors';
import {
  CLI_LOCAL_RUN_ID,
  focusRun,
  foregroundReader,
  scriptPopupView,
  scriptStageIndex,
  selectedRunId,
  rootRunId,
  chatField,
  chatRequests,
} from './cliState';
import { sessionView, listing } from './sessionView';
import { useSignal } from './useSignal';
import type { RunId, TranscriptView } from '@texra-ai/worldline/schemas';

const selectedTranscript = computed(() =>
  transcriptOf(sessionView().get(), selectedRunId.get()),
);

export const scriptAvailable = computed(() =>
  Boolean(selectedTranscript.get()?.stages.length),
);
export const transcriptAvailable = computed(() => {
  const view = selectedTranscript.get();
  return view !== undefined && transcriptTail(view).last !== undefined;
});

/** Follow only the run whose text the reader shows. */
export function useTranscript(runId: RunId | undefined) {
  return useSignal(
    useMemo(
      () =>
        computed(() =>
          runId === undefined
            ? undefined
            : transcriptOf(sessionView().get(), runId),
        ),
      [runId],
    ),
  );
}

// Moving the highlight between calls keeps the same child subscriptions.
const chosenStageId = computed(() => scriptPopupView.get().stageId);

/**
 * Keep the root for scrollback and local notices, the focused stream,
 * and any open reader. Only the displayed script needs its calls' previews.
 * A pending decision can leave a local notice in the asking run.
 */
export const paintedRunIds = computed((): readonly RunId[] => {
  const view = listing.get();
  const ids = new Set<RunId>();
  for (const { runId } of chatRequests.get()) ids.add(runId);
  const root = rootRunId.get();
  const selected = selectedRunId.get();
  const reader = foregroundReader.get();
  if (root !== undefined) ids.add(root);
  if (selected !== undefined && selected !== CLI_LOCAL_RUN_ID)
    ids.add(selected);
  if (reader) ids.add(reader.runId);
  if (reader?.kind === 'script') {
    const parent = runViewOf(view, reader.runId);
    const stages =
      transcriptOf(sessionView().get(), reader.runId)?.stages ?? [];
    const stage = stages[scriptStageIndex(stages, chosenStageId.get())];
    if (parent && stage)
      for (const id of stageChildIds(parent, view, stage.id)) ids.add(id);
  }
  return [...ids];
});

export interface LocalNotice {
  readonly runId: RunId;
  /** Its `seqNo` is the transcript seq of the row it follows; 0 before any. */
  readonly row: TranscriptRow;
}

/** The transcript seq a row finishes at, for the notice join. */
function rowSeq(row: TranscriptRow): number {
  return row.finalSeqNo ?? row.seqNo;
}

export const notices = chatField('localNotices');

/** A result the TUI itself reports (a slash command, a model fallback): a
 *  dim, marked row, so it never reads as the model speaking. */
export function appendLocalNotice(text: string, runId?: RunId): void {
  appendLocalTranscriptEntry('notice', text, runId);
}

export function appendLocalErrorTranscript(text: string, runId?: RunId): void {
  appendLocalTranscriptEntry('error', text, runId);
}

export function appendLocalUserTranscript(text: string): void {
  appendLocalTranscriptEntry('user', text);
}

/** The one non-event row producer. */
function localTranscriptRow(
  kind: 'notice' | 'error' | 'user',
  id: string,
  seqNo: number,
  text: string,
): TranscriptRow {
  const base = { id, seqNo, origin: 'local', timestamp: Date.now() } as const;
  const body = transcriptText(text);
  if (kind === 'error') {
    return {
      ...base,
      level: 'error',
      kind: 'error',
      summary: body,
      details: [],
    };
  }
  if (kind === 'user') {
    return {
      ...base,
      level: 'info',
      kind: 'user',
      text: body,
      attachments: [],
      media: [],
    };
  }
  return { ...base, level: 'info', kind: 'log', text: body };
}

function appendLocalTranscriptEntry(
  kind: 'notice' | 'error' | 'user',
  text: string,
  explicitRunId?: RunId,
): void {
  const normalized = text.trim();
  if (!normalized) return;
  const view = listing.get();
  const active = selectedRunId.get();
  // A local row lands on the root run once one exists, else on the active
  // run's parent (or the active run itself), else on the pre-run transcript.
  const runId =
    explicitRunId ??
    rootRunId.get() ??
    (active === undefined
      ? CLI_LOCAL_RUN_ID
      : (runViewOf(view, active)?.parentId ?? active));
  focusRun(runId, { when: 'unset' });
  const transcript = transcriptOf(sessionView().get(), runId);
  const last = transcript && transcriptTail(transcript).last;
  notices.set([
    ...notices.get(),
    {
      runId,
      row: localTranscriptRow(
        kind,
        `local:${crypto.randomUUID()}`,
        last === undefined ? 0 : rowSeq(last),
        normalized,
      ),
    },
  ]);
}

/** The pre-run notices become the root's opening rows once it exists. */
export function moveLocalTranscriptToRun(runId: RunId): void {
  if (runId === CLI_LOCAL_RUN_ID) return;
  const current = notices.get();
  if (!current.some((notice) => notice.runId === CLI_LOCAL_RUN_ID)) {
    return;
  }
  notices.set(
    current.map((notice) =>
      notice.runId === CLI_LOCAL_RUN_ID
        ? { runId, row: { ...notice.row, seqNo: 0 } }
        : notice,
    ),
  );
  focusRun(runId, { when: 'local' });
}

export function clearLocalTranscript(): void {
  const current = notices.get();
  const kept = current.filter((notice) => notice.runId !== CLI_LOCAL_RUN_ID);
  if (kept.length !== current.length) notices.set(kept);
  focusRun(null, { when: 'local' });
}

/** The last transcript row can still be changing. Notices after it
 *  stay in the tail so a fragment updates the right row. */
export interface TranscriptRows {
  readonly before: Chunk.Chunk<TranscriptRow>;
  readonly tail: Chunk.Chunk<TranscriptRow>;
  readonly finalRows: number;
}

/** Local notices keep their positions as the last row grows. */
export function useTranscriptRows(
  transcript: TranscriptView | undefined,
  runNotices?: readonly LocalNotice[],
): TranscriptRows {
  const tail = transcript && transcriptTail(transcript);
  const source = tail?.base;
  const last = source === transcript ? undefined : tail?.last;

  const base = useMemo(() => {
    const rows = source?.rows ?? [];
    let finalRows = source?.finalRows ?? 0;
    const finalSeq = finalRows === 0 ? 0 : rowSeq(rows[finalRows - 1]);
    let rest = Chunk.fromArrayUnsafe(rows);
    let joined = Chunk.empty<TranscriptRow>();
    let next = 0;
    let lastIndex = rows.length - 1;
    // Completion can arrive out of order. A notice follows the contiguous
    // prefix through its anchor. Share the untouched slices between notices.
    for (const { row } of runNotices ?? []) {
      const first = next;
      while (next < rows.length && rowSeq(rows[next]) <= row.seqNo) next++;
      const [before, after] = Chunk.splitAt(rest, next - first);
      joined = Chunk.append(Chunk.appendAll(joined, before), row);
      rest = after;
      if (next < rows.length) lastIndex++;
      if (row.seqNo <= finalSeq) finalRows++;
    }
    const [before, tail] = Chunk.splitAt(
      Chunk.appendAll(joined, rest),
      Math.max(0, lastIndex),
    );
    return { before, tail, finalRows };
  }, [source, runNotices]);
  return useMemo(
    () =>
      last
        ? { ...base, tail: Chunk.prepend(Chunk.drop(base.tail, 1), last) }
        : base,
    [base, last],
  );
}

/** The conversation shared by the finalized and live panes. */
export interface ConversationRows extends TranscriptRows {
  readonly rows: Chunk.Chunk<TranscriptRow>;
  readonly working: boolean;
}

export function useConversationRows(
  runId: RunId | undefined,
): ConversationRows {
  const run = runViewOf(useSignal(listing), runId);
  const transcript = useTranscript(runId);
  const all = useSignal(notices);
  const working = run !== undefined && isWorking(run);
  const runNotices = useMemo(
    () =>
      all
        .filter((notice) => notice.runId === runId)
        .sort((a, b) => a.row.seqNo - b.row.seqNo),
    [runId, all],
  );
  const source = useTranscriptRows(transcript, runNotices);
  return useMemo(
    () => ({
      ...source,
      rows: Chunk.appendAll(source.before, source.tail),
      working,
    }),
    [source, working],
  );
}

/** A refused runtime request, worded into the run it named. The user's own
 *  cancellation is not a failure and writes nothing. */
export function appendLocalRequestRejection(
  error: RequestError,
  runId?: RunId,
): void {
  if (error._tag === 'Cancelled') return;
  appendLocalErrorTranscript(requestErrorText(error), runId);
}

const CHANNEL = 'cli.transcript';

/**
 * A runtime request that defected in process: `SessionBridge` logs the cause
 * and answers `Internal`; with no bridge in the middle the same defect is
 * logged here and worded for the surface that issued the request. The CLI's
 * log sink is silent, so the wording carries the cause itself.
 */
export function reportRequestDefect(
  cause: Cause.Cause<unknown>,
): Effect.Effect<string> {
  const message = toErrorMessage(cause);
  return Effect.logError(`Runtime request failed: ${message}`).pipe(
    withLogChannel(CHANNEL),
    Effect.as(`The request failed inside TeXRA: ${message}`),
  );
}
