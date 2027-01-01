/**
 * Notices from the terminal (a model fallback, a skill activation, a slash
 * command) belong to the conversation at the transcript position where
 * they were written. They are not events in the stored session.
 */

import { useMemo } from 'react';
import { computed } from '@lit-labs/signals';
import { Array as Arr, Cause, Chunk, Effect } from 'effect';

import type { RunHandle, Session } from '@texra-ai/worldline';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  transcriptPrefix,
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
  type RuntimeCommand,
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
import { sessionView, listing, useRun } from './sessionView';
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
  return view !== undefined && transcriptTail(view).base.rows.length > 0;
});

/** The script popup lists calls and their status. Output in an open
 * card changes neither, so the popup can keep the same snapshot. */
export function useScriptTranscript(runId: RunId) {
  return useSignal(
    useMemo(
      () =>
        computed(() => {
          const transcript = transcriptOf(sessionView().get(), runId);
          return transcript && transcriptTail(transcript).base;
        }),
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
export const paintedRunIds = computed(
  (): readonly RunId[] => {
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
      const view = listing.get();
      const parent = runViewOf(view, reader.runId);
      const stages =
        transcriptOf(sessionView().get(), reader.runId)?.stages ?? [];
      const stage = stages[scriptStageIndex(stages, chosenStageId.get())];
      if (parent && stage)
        for (const id of stageChildIds(parent, view, stage.id)) ids.add(id);
    }
    return [...ids];
  },
  { equals: Arr.makeEquivalence(Object.is) },
);

export interface LocalNotice {
  readonly runId: RunId;
  /** The commit visible when this notice was written or assigned.
   * A later run under the same id must not inherit it. */
  readonly through: RunHandle['activation'];
  /** Its `seqNo` is the transcript seq of the row it follows; 0 before any. */
  readonly row: TranscriptRow;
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
  const snapshot = sessionView().get();
  const transcript = transcriptOf(snapshot, runId);
  const last = transcript && transcriptTail(transcript).base.rows.at(-1);
  const body = transcriptText(normalized);
  const base = {
    id: `local:${crypto.randomUUID()}`,
    seqNo: last?.seqNo ?? 0,
    origin: 'local',
    timestamp: Date.now(),
    level: kind === 'error' ? 'error' : 'info',
  } as const;
  const row: TranscriptRow =
    kind === 'error'
      ? { ...base, level: 'error', kind, summary: body, details: [] }
      : kind === 'user'
        ? { ...base, kind, text: body, attachments: [], media: [] }
        : { ...base, kind: 'log', text: body };
  notices.set([...notices.get(), { runId, through: snapshot.cursor, row }]);
}

/** The pre-run notices become the root's opening rows once it exists. */
export function moveLocalTranscriptToRun({
  runId,
  activation,
}: RunHandle): void {
  if (runId === CLI_LOCAL_RUN_ID) return;
  const current = notices.get();
  if (!current.some((notice) => notice.runId === CLI_LOCAL_RUN_ID)) {
    return;
  }
  notices.set(
    current.map((notice) =>
      notice.runId === CLI_LOCAL_RUN_ID
        ? { runId, through: activation, row: notice.row }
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

/** Rows before the first live edit retain their rendered lines.
 * The remainder includes any notices interleaved with open calls. */
export interface TranscriptRows {
  /** The source of the unchanged rows, including their notice positions. */
  readonly base: TranscriptView | undefined;
  readonly notices: readonly LocalNotice[] | undefined;
  readonly length: number;
  readonly prefix: number;
  readonly rowAt: (index: number) => TranscriptRow;
  readonly finalRows: number;
}

/** Can the reader keep this many rows? A change to the live tail
 * leaves the printed rows and the lines preceding that tail intact.
 * A new row can precede a notice with the same sequence number. */
export function keepsTranscriptRows(
  previous: TranscriptRows,
  current: TranscriptRows,
  count: number,
): boolean {
  if (
    previous.notices !== current.notices ||
    count > previous.prefix ||
    count > current.prefix
  )
    return false;
  const before = previous.base;
  const after = current.base;
  if (before?.rows === after?.rows) return true;
  if (!before || !after) return false;
  const prefix = transcriptPrefix(before, after);
  if (prefix === undefined) return false;
  if (prefix >= count) return true;
  // The merged prefix can also include notices. The last one needed
  // must precede the first unverified row on both sides, strictly
  // because transcript rows come first at the same sequence number.
  const notice = previous.notices?.[count - prefix - 1];
  return (
    notice !== undefined &&
    notice.row.seqNo < (before.rows[prefix]?.seqNo ?? Infinity) &&
    notice.row.seqNo < (after.rows[prefix]?.seqNo ?? Infinity)
  );
}

/** Local notices keep their positions as open rows grow. */
export function useTranscriptRows(
  transcript: TranscriptView | undefined,
  runNotices?: readonly LocalNotice[],
): TranscriptRows {
  const tail = useMemo(
    () => transcript && transcriptTail(transcript),
    [transcript],
  );
  const base = tail?.base;
  // Leave the last open stream out of the cached lines from the start.
  // Concurrent calls can also change an earlier row.
  const first =
    base && transcript
      ? Math.max(
          base.finalRows,
          Math.min(
            base.rows.length - 1,
            transcriptPrefix(base, transcript) ?? 0,
          ),
        )
      : 0;
  const merged = useMemo(() => {
    const rows = base?.rows ?? [];
    let finalRows = base?.finalRows ?? 0;
    const through = rows[finalRows - 1]?.seqNo ?? 0;
    let rest = Chunk.fromArrayUnsafe(rows);
    let joined = Chunk.empty<TranscriptRow>();
    let next = 0;
    let prefix = first;
    // A notice follows the rows already in view, even when parallel
    // calls finish out of order. A stream temporarily hidden by a
    // whitespace replacement can still return before its notice.
    for (const { row } of runNotices ?? []) {
      const start = next;
      let end = rows.length;
      while (next < end) {
        const mid = Math.floor((next + end) / 2);
        if (Arr.getUnsafe(rows, mid).seqNo <= row.seqNo) next = mid + 1;
        else end = mid;
      }
      const [before, after] = Chunk.splitAt(rest, next - start);
      joined = Chunk.append(Chunk.appendAll(joined, before), row);
      rest = after;
      if (next <= first) prefix++;
      if (row.seqNo <= through) finalRows++;
    }
    return { rows: Chunk.appendAll(joined, rest), prefix, finalRows };
  }, [base, first, runNotices]);
  return useMemo(
    () => ({
      base,
      notices: runNotices,
      length: merged.rows.length,
      prefix: merged.prefix,
      finalRows: merged.finalRows,
      rowAt(index: number) {
        const row = Chunk.getUnsafe(merged.rows, index);
        return tail && index >= merged.prefix ? tail.current(row) : row;
      },
    }),
    [base, runNotices, merged, tail],
  );
}

/** The conversation shared by the finalized and live panes. */
export interface ConversationRows extends TranscriptRows {
  readonly working: boolean;
}

export function useConversationRows(
  runId: RunId | undefined,
): ConversationRows {
  const run = useRun(runId);
  const transcript = useSignal(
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
  const all = useSignal(notices);
  const working = run !== undefined && isWorking(run);
  const createdAt = run?.createdAt;
  const runNotices = useMemo(
    () =>
      all
        .filter(
          (notice) =>
            notice.runId === runId &&
            (createdAt === undefined || notice.through >= createdAt),
        )
        .sort((a, b) => a.row.seqNo - b.row.seqNo),
    [runId, createdAt, all],
  );
  const source = useTranscriptRows(transcript, runNotices);
  return useMemo(() => ({ ...source, working }), [source, working]);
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

/** Ask the session, saying a refusal in `runId`; whether it took the
 *  request. */
export const requestOrSay = (
  session: Pick<Session, 'request'>,
  command: RuntimeCommand,
  runId?: RunId,
): Effect.Effect<boolean> =>
  session.request(command).pipe(
    Effect.match({
      onFailure: (error) => {
        appendLocalRequestRejection(error, runId);
        return false;
      },
      onSuccess: () => true,
    }),
  );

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
    withLogChannel('cli.transcript'),
    Effect.as(`The request failed inside TeXRA: ${message}`),
  );
}
