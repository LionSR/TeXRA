/**
 * Local CLI rows: notices the TUI itself prints into a conversation (a model
 * fallback, a skill activation, a slash-command result). They are not
 * events and never part of the session view; they are one list of
 * `{ runId, row }`, joined into the run's rows by the notice row's `seqNo`
 * (the position it was written after) in {@link useConversationRows}: a join of
 * two inputs ordered by the same transcript seq, so a row the session view's
 * residency cap drops never shifts a notice.
 */

import { useMemo } from 'react';
import { computed } from '@lit-labs/signals';
import { Array as Arr, Cause, Effect } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { stageChildIds, transcriptText } from '@texra-ai/worldline/transcript';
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
import type { RunId } from '@texra-ai/worldline/schemas';

const selectedTranscript = computed(() =>
  transcriptOf(sessionView().get(), selectedRunId.get()),
);

export const scriptAvailable = computed(() =>
  Boolean(selectedTranscript.get()?.stages.length),
);
export const transcriptAvailable = computed(() =>
  Boolean(selectedTranscript.get()?.rows.length),
);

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
  const last = transcriptOf(sessionView().get(), runId)?.rows.at(-1);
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

/** The conversation shared by the finalized and live panes. */
export interface ConversationRows {
  readonly rows: readonly TranscriptRow[];
  readonly finalRows: number;
  readonly working: boolean;
}

/**
 * A run's rows as the conversation paints them: its transcript with this
 * TUI's notices for it inserted after the last row whose seq is at or below
 * their own `seqNo`, in notice order, so the merged index is the print
 * order. A notice written before the run's first row goes ahead of it. The
 * merged `finalRows` is the finished prefix plus every notice anchored
 * inside it (a notice is immutable the moment it is written, and keeps its
 * identity across merges). Both conversation panes read this one join.
 */
export function useConversationRows(
  runId: RunId | undefined,
): ConversationRows {
  const run = runViewOf(useSignal(listing), runId);
  const transcript = useTranscript(runId);
  const all = useSignal(notices);
  const working = run !== undefined && isWorking(run);
  return useMemo(() => {
    const rows = transcript?.rows ?? [];
    const finalRows = transcript?.finalRows ?? 0;
    const runNotices =
      runId === undefined ? [] : all.filter((notice) => notice.runId === runId);
    if (runNotices.length === 0) return { rows, finalRows, working };
    const finalSeq = finalRows === 0 ? 0 : rowSeq(rows[finalRows - 1]);
    const out: TranscriptRow[] = [];
    let next = 0;
    const flushThrough = (seq: number): void => {
      while (next < rows.length && rowSeq(rows[next]) <= seq) {
        out.push(rows[next]);
        next += 1;
      }
    };
    for (const { row } of runNotices.toSorted(
      (a, b) => a.row.seqNo - b.row.seqNo,
    )) {
      flushThrough(row.seqNo);
      out.push(row);
    }
    for (; next < rows.length; next += 1) out.push(rows[next]);
    return {
      rows: out,
      working,
      finalRows:
        finalRows +
        Arr.countBy(runNotices, (notice) => notice.row.seqNo <= finalSeq),
    };
  }, [runId, transcript, all, working]);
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
