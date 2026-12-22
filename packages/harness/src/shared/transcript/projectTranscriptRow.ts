/**
 * The transcript row builders: what each thing a run says looks like as the row
 * every host paints. The transcript projection decides which builder an event
 * reaches and supplies the row envelope; these turn typed, already-decoded
 * values into rows and never parse.
 *
 * Membership for a decoded `log` payload is a single allowlist: every message
 * type either produces a row or is explicitly decided against in
 * {@link logPayloadRow}, and the switch is exhaustive over its payloads, so
 * adding one fails to compile rather than silently missing from a host. Row
 * density (one-liner or expanded card) is a paint-time choice; it is never
 * expressed by withholding a row.
 */
import {
  MESSAGE_TYPES,
  type ErrorLogData,
  type FollowUpSender,
  type MessageSender,
  modelFailureMessage,
  reasonPhrase,
  type LogPayload,
} from '@shared/schemas';
import type { RunLookup } from '@shared/tools/executionsDisplay';
import { formatCompactTokenCount } from '@utils/text/stringUtils';

import {
  paintsNothing,
  transcriptText,
  type TranscriptText,
} from './transcriptText';
import {
  ERROR_DETAIL_KEYS,
  type ErrorDetailKey,
  type ErrorRow,
  type ErrorRowDetail,
  type LogRow,
  type StatItem,
  type TranscriptRow,
  type TranscriptRowBase,
} from './transcriptRow';

// ---------------------------------------------------------------------------
// Text rows
// ---------------------------------------------------------------------------

/** The zero-width characters and blank lines a text leads with. */
const BLANK_LEAD = /^(?:\u200B|\u200C|\u200D|\uFEFF|[ \t]*\r?\n)+/;

/** A model or log text as a row shows it: without the zero-width
 *  characters and blank lines it leads with, or none when nothing in it
 *  paints. */
export function shownText(text: string): TranscriptText | undefined {
  const shown = text.slice(BLANK_LEAD.exec(text)?.[0].length ?? 0);
  return paintsNothing(shown) ? undefined : transcriptText(shown);
}

/** A plain log row, or no row when the text paints nothing. */
function plainLogRow(
  base: TranscriptRowBase,
  text: string,
): LogRow | undefined {
  const shown = shownText(text);
  return shown === undefined
    ? undefined
    : { ...base, kind: 'log', text: shown };
}

// ---------------------------------------------------------------------------
// Error
// ---------------------------------------------------------------------------

/**
 * An error's detail fields, by key: a model failure's from its verdict (its
 * plain words, provider, status and request id), any other failure's from
 * its own words.
 */
function errorFields(
  data: ErrorLogData,
): Partial<Record<ErrorDetailKey, string | number>> {
  const { failure, operation } = data;
  if (failure === undefined) return { message: data.message, operation };
  const status = failure.source === 'model' ? failure.status : undefined;
  return {
    message: modelFailureMessage(failure),
    operation,
    provider: failure.provider,
    statusCode: status,
    statusText: status === undefined ? undefined : reasonPhrase(status),
    requestId: failure.source === 'model' ? failure.requestId : undefined,
  };
}

function errorDetails(
  data: ErrorLogData | undefined,
  summary: string,
): ErrorRowDetail[] {
  if (!data) return [];
  const fields = errorFields(data);
  return ERROR_DETAIL_KEYS.flatMap((key) => {
    const value = fields[key];
    // The message is the summary on most failures; repeating it under the
    // summary says nothing.
    if (value == null || (key === 'message' && value === summary)) return [];
    const text = String(value);
    return text.trim() === '' ? [] : [{ key, value: text }];
  });
}

function errorRow(
  base: TranscriptRowBase,
  summary: string,
  data: ErrorLogData | undefined,
): ErrorRow {
  return {
    ...base,
    kind: 'error',
    // An error logged with no words still reads as one, on every host.
    summary: transcriptText(summary.trim() === '' ? 'Error occurred' : summary),
    details: errorDetails(data, summary),
    ...(data?.failure !== undefined && { failure: data.failure }),
  };
}

// ---------------------------------------------------------------------------
// Context management
// ---------------------------------------------------------------------------

/**
 * A reduced output ceiling whose adjusted ceiling is still this high is a
 * minor housekeeping detail, not something to interrupt a reader with.
 */
const MAX_TOKENS_REDUCED_DISPLAY_THRESHOLD = 32_768;

// ---------------------------------------------------------------------------
// Log payload rows
// ---------------------------------------------------------------------------

/** Payloads shown as individual logs. Text and compaction updates
 *  have their own rows. */
export type LogRowPayload = Exclude<
  LogPayload,
  {
    messageType:
      | typeof MESSAGE_TYPES.MODEL_RESPONSE
      | typeof MESSAGE_TYPES.THINKING
      | typeof MESSAGE_TYPES.CONTEXT_COMPACTION_ACTIVITY;
  }
>;

/** A user message's sender as its row carries it: nobody for the person,
 *  and a run with its label in the session, when it has one. */
function messageSender(
  from: FollowUpSender | undefined,
  lookupRun: RunLookup | undefined,
): MessageSender | undefined {
  if (from === undefined || from.kind === 'user') return undefined;
  if (from.kind === 'self') return { kind: 'self' };
  const { kind, runId, uid, elsewhere } = from;
  if (elsewhere) {
    const folder = elsewhere.project.split(/[\\/]/).findLast(Boolean);
    return { kind, runId, label: `${elsewhere.label} (${folder})` };
  }
  const sender = uid && lookupRun?.(runId, uid);
  if (!sender) return { kind, runId };
  const label = sender.label.trim();
  return {
    kind,
    runId,
    createdAt: sender.createdAt,
    ...(label && label !== from.runId ? { label } : {}),
  };
}

export function logPayloadRow(
  base: TranscriptRowBase,
  text: string,
  payload: LogRowPayload,
  forkAt?: number,
  lookupRun?: RunLookup,
): TranscriptRow | undefined {
  switch (payload.messageType) {
    case MESSAGE_TYPES.USER_MESSAGE: {
      const from = payload.data?.from;
      const sender = messageSender(from, lookupRun);
      return {
        ...base,
        kind: 'user',
        ...(sender === undefined ? {} : { sender }),
        ...(from?.kind === 'user' ? { source: from.source ?? null } : {}),
        text: transcriptText(text),
        ...(payload.data?.scriptDelivery ? { scriptDelivery: true } : {}),
        attachments: payload.data?.attachments ?? [],
        media: payload.data?.media ?? [],
        ...(forkAt === undefined ? {} : { forkAt }),
      };
    }

    case MESSAGE_TYPES.ERROR:
      return errorRow(base, text, payload.data);

    case MESSAGE_TYPES.WEB_SEARCH: {
      const { query } = payload.data;
      return {
        ...base,
        kind: 'webSearch',
        ...(query !== undefined ? { query } : {}),
      };
    }

    case MESSAGE_TYPES.CONTEXT_MANAGEMENT: {
      const data = payload.data;
      if (data.reducedMaxTokens >= MAX_TOKENS_REDUCED_DISPLAY_THRESHOLD) {
        return undefined;
      }
      const items: StatItem[] = [
        {
          key: 'maxTokens',
          label: 'Max tokens reduced',
          value: `${formatCompactTokenCount(data.originalMaxTokens)} → ${formatCompactTokenCount(data.reducedMaxTokens)}`,
        },
        {
          key: 'utilization',
          label: 'Context utilization',
          value: `${data.utilizationBefore.toFixed(1)}%`,
        },
      ];
      items.push({
        key: 'contextWindow',
        label: 'Context window',
        value: formatCompactTokenCount(data.contextWindow),
      });
      return {
        ...base,
        kind: 'contextManagement',
        label: 'Max tokens reduced',
        items,
      };
    }

    case MESSAGE_TYPES.PROGRESS_STATUS:
      return {
        ...base,
        kind: 'progressStatus',
        summary: transcriptText(text.trim() || 'Status update'),
      };

    case MESSAGE_TYPES.DEFAULT:
      return plainLogRow(base, text);

    default:
      // A persisted payload can carry a messageType this build does not
      // know, so the failure names it.
      payload satisfies never;
      throw new Error(`Unprojected log payload: ${JSON.stringify(payload)}`);
  }
}
