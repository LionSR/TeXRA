/**
 * The transcript row model both hosts render.
 *
 * One row kind per thing a run says, carrying the typed payload and the
 * complete text. Rows are a projection output built from already-decoded values
 * by the transcript projection, so this is a plain type, not a schema:
 * nothing parses it, and a schema would own no boundary.
 *
 * Text is untruncated. Elision is measurement ({@link TranscriptText}),
 * applied by the painter at its own width.
 */
import { absurd } from 'effect';
import {
  TOOL_CALL_STATUS,
  isLoopDriven,
  type RunIdentity,
  type ModelFailure,
  type MediaAttachmentKind,
  type LogLevel,
  type CompactionActivityData,
  type CompactionActivityOutcome,
  type ResponseCut,
  type RunId,
  type ToolCallLog,
  type StoredMedia,
} from '@shared/schemas';
import type { ReadonlyDeep } from '@shared/session/readonlyDeep';
import {
  formatCompactTokenCount,
  formatResultCount,
  joinFacts,
} from '@utils/text/stringUtils';

import type { ToolRowModel } from './toolRowModel';
import type { TranscriptText } from './transcriptText';

// ---------------------------------------------------------------------------
// Envelope
// ---------------------------------------------------------------------------

/**
 * Fields every row carries, stamped by the transcript projection from the event
 * that wrote it. Optional keys are spread-omitted rather than set to
 * `undefined`, so a row built from the same facts twice is structurally
 * identical.
 */
export interface TranscriptRowBase {
  /** The writing event's id (a card's, a stream's, a stage's) or its durable
   *  coordinates; stable across deltas. */
  readonly id: string;
  /** First-appearance order of the row within its run's transcript: the
   *  projection's slot counter. A host-local row carries the position it was
   *  written after (0: before every row), which places it in the merge. */
  readonly seqNo: number;
  readonly timestamp: number;
  readonly level: LogLevel;
  /** The stage the row belongs to (`Stage.id`), from its event's
   *  `stageId`. */
  readonly stageId?: string;
  /** Present when a host synthesized this row rather than the projection
   *  building it from an event: a local notice the run itself never recorded. Such a
   *  row is immutable from birth, carries the host's own id, and takes its
   *  place in the order where the host merges it into the run's rows. */
  readonly origin?: 'local';
}

// ---------------------------------------------------------------------------
// Row variants
// ---------------------------------------------------------------------------

/** Model text and thinking share one shape: streaming markdown. */
export interface StreamingTextRow extends TranscriptRowBase {
  readonly kind: 'assistant' | 'thinking';
  readonly text: TranscriptText;
  /** True while the producer is still appending to `text`. */
  readonly streaming: boolean;
  /** The limit that ended an assistant's answer early, from its
   *  response; each reader words it. */
  readonly cut?: ResponseCut;
}

/** Who sent a message a run took, when not the person: another run (with
 *  its label as the session names it, when it has one, and whether the
 *  session still holds it, so a host links only to a run it can show), a
 *  host's notice by its source, or the run's own note for a later time. */
export type MessageSender =
  | {
      readonly kind: 'run';
      readonly runId: RunId;
      readonly label?: string;
      readonly inSession: boolean;
    }
  | { readonly kind: 'notification'; readonly source: string }
  | { readonly kind: 'self' };

/** A message the run took: the person's own, or one a run or a
 *  notification sent it. */
export interface UserRow extends TranscriptRowBase {
  readonly kind: 'user';
  /** Who sent it; absent on the person's own message. Every host draws a
   *  message with a sender as received from it, never as the person's. */
  readonly sender?: MessageSender;
  /** The message as its follow-up shows it (`followUpDisplay`): a delivery
   *  or notice is its summary, not its envelope. */
  readonly text: TranscriptText;
  /** Present on a background script's delivery, whose text is its summary. */
  readonly scriptDelivery?: true;
  /** Media that was sent to the model beside the text, by kind (no bytes);
   *  empty when none was. */
  readonly attachments: readonly MediaAttachmentKind[];
  /** What a follow-up attached, by address, which "Fork from here" carries;
   *  empty when it attached nothing. */
  readonly media: readonly StoredMedia[];
  /** The finished point "Fork from here" cuts at: the `seq` of the wait the
   *  run stood at before it took this message. Absent on the first message,
   *  which no wait precedes. */
  readonly forkAt?: number;
}

/** The fields an error's detail block shows, in display order. */
export const ERROR_DETAIL_KEYS = Object.freeze([
  'message',
  'operation',
  'provider',
  'statusCode',
  'statusText',
  'requestId',
] as const);
/** One of {@link ERROR_DETAIL_KEYS}. */
export type ErrorDetailKey = (typeof ERROR_DETAIL_KEYS)[number];

/**
 * One `key: value` line of an error's detail block, pre-stringified so both
 * hosts show the same rendering of the same field.
 */
export interface ErrorRowDetail {
  readonly key: ErrorDetailKey;
  readonly value: string;
}

/** A failure the run recorded, with its detail lines. */
export interface ErrorRow extends TranscriptRowBase {
  readonly kind: 'error';
  /** The failure headline. */
  readonly summary: TranscriptText;
  /** Canonical detail field set, in display order: a host shows each as a
   *  `key: value` line. */
  readonly details: readonly ErrorRowDetail[];
  /** The model call's failure the row records, as its verdict: an app
   *  with words of its own for it shows them where the row shows the
   *  verdict's plain words (the summary, or the `message` detail). */
  readonly failure?: ModelFailure;
}

/** One tool call's card. */
export interface ToolRow extends TranscriptRowBase {
  readonly kind: 'tool';
  /** What a host paints for the call, live output included. */
  readonly model: ToolRowModel;
  /** The card the row was built from, without live output: what a
   *  conversation export formats. */
  readonly log: ToolCallLog;
  /** A script's call's section, as its card's `tool.start` names it. */
  readonly section?: string;
  /** The run waited or ended while the call was open: the call never
   *  finished, so nothing records how it ended, and the row reads failed
   *  with {@link CUT_BY_RUN_END_NOTE} as its model's error. A result that
   *  lands once the run runs again replaces it. */
  readonly cutByRunEnd?: true;
}

/** What a call the run's end cut short ({@link ToolRow.cutByRunEnd}) reads
 *  as, to the model reading the run, an export and the tool's card alike. */
export const CUT_BY_RUN_END_NOTE = 'The task ended before this tool completed.';

/** A web search the model ran; its headline is the query ({@link rowHeadline}). */
export interface WebSearchRow extends TranscriptRowBase {
  readonly kind: 'webSearch';
  readonly query?: string;
}

/** One labeled number from a context-management row. */
export interface StatItem {
  /** Stable key hosts use to pick an icon; never shown as-is. */
  readonly key: 'maxTokens' | 'utilization' | 'contextWindow';
  readonly label: string;
  readonly value: string;
}

/** A note on the context window: its label and its numbers. */
export interface ContextManagementRow extends TranscriptRowBase {
  readonly kind: 'contextManagement';
  readonly label: string;
  readonly items: readonly StatItem[];
}

/** A status note: its message, and no untyped payload beside it. */
export interface ProgressStatusRow extends TranscriptRowBase {
  readonly kind: 'progressStatus';
  readonly summary: TranscriptText;
}

/** Where a compaction stands: running, its outcome, or interrupted when
 *  its run stopped before one. */
export type CompactionActivityStatus =
  | 'running'
  | CompactionActivityOutcome
  | 'interrupted';

/** One stable transcript block projected from a correlated activity
 *  lifecycle; its status says what else it carries. */
export type CompactionActivityBlock = {
  readonly operationId: string;
  readonly startPosition: number;
  readonly startedAt: number;
} & (
  | { readonly status: 'running' }
  | {
      readonly status: 'interrupted';
      /** The result boundary that finalized an unmatched start; absent
       *  while a later row only moved past it, when its outcome may still
       *  replace the interruption. */
      readonly finalThroughSeqNo?: number;
    }
  | {
      readonly status: 'completed';
      /** What the compaction freed. */
      readonly freed: Extract<
        CompactionActivityData,
        { state: 'completed' }
      >['freed'];
      /** How many messages an edit the agent asked for replaced; absent
       *  for a summary. */
      readonly replaced?: number;
    }
  | { readonly status: 'failed' | 'cancelled' | 'skipped' }
);

const COMPACTION_ACTIVITY_LABEL: Record<CompactionActivityStatus, string> =
  Object.freeze({
    running: 'Compacting context…',
    completed: 'Context compacted',
    failed: 'Context compaction failed',
    cancelled: 'Context compaction cancelled',
    skipped: 'Context compaction was not needed',
    interrupted: 'Context compaction interrupted',
  });

/** One compaction of the run's context, from its start to its outcome. */
export interface CompactionActivityRow extends TranscriptRowBase {
  readonly kind: 'compactionActivity';
  readonly block: CompactionActivityBlock;
  readonly label: string;
}

/** A plain log line: a `default` row, or a row with no message type. */
export interface LogRow extends TranscriptRowBase {
  readonly kind: 'log';
  readonly text: TranscriptText;
}

/** One row of a run's transcript, by its `kind`. */
export type TranscriptRow =
  | StreamingTextRow
  | UserRow
  | ErrorRow
  | ToolRow
  | WebSearchRow
  | ContextManagementRow
  | ProgressStatusRow
  | CompactionActivityRow
  | LogRow;

/** The `kind` of a {@link TranscriptRow}. */
export type TranscriptRowKind = TranscriptRow['kind'];

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

/** A completed or failed tool, including one the end of its run cut short. */
export const isFinishedTool = (row: TranscriptRow): boolean =>
  row.kind === 'tool' &&
  (row.model.status === TOOL_CALL_STATUS.COMPLETED ||
    row.model.status === TOOL_CALL_STATUS.FAILED);

/**
 * An external agent starts a fresh set of cards each turn. The native
 * loop keeps a pending response across activations and can still supply
 * the result that replaces an interrupted card.
 */
export function isFinalRow(row: TranscriptRow, identity: RunIdentity): boolean {
  switch (row.kind) {
    case 'compactionActivity':
      return (
        row.block.status !== 'running' &&
        (row.block.status !== 'interrupted' ||
          row.block.finalThroughSeqNo !== undefined)
      );
    case 'assistant':
    case 'thinking':
      return !row.streaming;
    case 'tool':
      return (
        isFinishedTool(row) && (!row.cutByRunEnd || !isLoopDriven(identity))
      );
    case 'webSearch':
    case 'user':
    case 'error':
    case 'contextManagement':
    case 'progressStatus':
    case 'log':
      return true;
    default:
      return absurd(row);
  }
}

/** The headline a row leads with: its own text, untrimmed and unsanitized;
 *  a host sanitizes for its surface at paint. */
export function rowHeadline(row: ReadonlyDeep<TranscriptRow>): string {
  switch (row.kind) {
    case 'assistant':
    case 'log':
    case 'user':
      return row.text.full;
    case 'error':
    case 'progressStatus':
      return row.summary.full;
    case 'thinking':
      return 'Thinking';
    case 'webSearch':
      return `Web Search${row.query ? `: "${row.query}"` : ''}`;
    case 'contextManagement':
    case 'compactionActivity':
      return row.label;
    case 'tool':
      return '';
  }
}

// ---------------------------------------------------------------------------
// Compaction activity
// ---------------------------------------------------------------------------

/**
 * The row for one projected compaction block: its id, ordering key and label,
 * stated once for every host.
 */
export function compactionActivityRow(
  block: CompactionActivityBlock,
): CompactionActivityRow {
  return {
    kind: 'compactionActivity',
    id: `compaction:${block.operationId}`,
    seqNo: block.startPosition,
    timestamp: block.startedAt,
    level: 'info',
    block,
    // `Context compacted · freed 41k tokens (78% → 22%)`; an edit the
    // agent asked for, `Agent edited its context · replaced 12 messages · …`.
    label:
      block.status === 'completed'
        ? joinFacts([
            block.replaced === undefined
              ? COMPACTION_ACTIVITY_LABEL.completed
              : 'Agent edited its context',
            block.replaced !== undefined &&
              `replaced ${formatResultCount(block.replaced, 'message')}`,
            block.freed.tokens > 0 &&
              `freed ${formatCompactTokenCount(block.freed.tokens)} tokens (${block.freed.utilizationBefore.toFixed(0)}% → ${block.freed.utilizationAfter.toFixed(0)}%)`,
          ])
        : COMPACTION_ACTIVITY_LABEL[block.status],
  };
}
