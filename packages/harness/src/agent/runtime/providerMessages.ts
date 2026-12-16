/**
 * The conversion between the package's turn and history values and their
 * storage-owned shapes (`@shared/schemas` `storedTurn.ts`), at the
 * run history's boundary: `RunHistory` stores what the loop authored through
 * {@link storedDraft} and folds what it reads through {@link runHistoryRows}.
 *
 * Provider evidence crosses as `{ kind, data }`: storage keeps the bytes and
 * the package's own schemas parse them back here, so a turn another build of
 * the package can no longer read is a rejection of that run, never a default.
 */
import { Effect, Result, Schema, absurd } from 'effect';

import {
  AssistantMessageSchema,
  checkPreparedHistory,
  MessageSchema,
  ModelOriginSchema,
  RemoteOperationSchema,
  type TurnResult,
  TurnResultSchema,
} from '@texra-ai/llm';
import {
  ContextEditPayloadSchema,
  ModelMessagePayloadSchema,
  StoredMessageSchema,
  type StoredTurnSchema,
  toJsonValue,
  type SessionRow,
  type SessionRowDraft,
  type StoredInputPart,
  type StoredMessage,
} from '@shared/schemas';
import type {
  DraftBlob,
  HistoryMessage,
  ModelMessagePayload,
  RunHistoryRow,
  WithBlobs,
} from '@shared/session/historyTurns';
import {
  RunHistoryInconsistent,
  type RunHistoryDraft,
} from '@shared/session/runState';
import type { StoredBlobs } from '@shared/session/database';
import { rowBlobs } from '@common/storage/textBlob';
import { toErrorMessage } from '@utils/errors/errorMessage';

import type { InputPart } from '@texra-ai/llm';

type AssertNever<T extends never> = T;
type StoredTurn = typeof StoredTurnSchema.Type;
type LlmMessage = typeof MessageSchema.Type;
/*
 * Storage owns its copy of the turn's vocabulary, so a provider change is no
 * stored format change; these keep the copy covering every value llm can
 * produce, so an llm that adds one fails to compile here instead of failing
 * to store a turn its provider already billed.
 */
type _EveryFinishReasonIsStored = AssertNever<
  Exclude<TurnResult['finishReason'], StoredTurn['finishReason']>
>;
type _EveryOutputPartIsStored = AssertNever<
  Exclude<
    TurnResult['content'][number]['kind'],
    StoredTurn['content'][number]['kind']
  >
>;
type _EveryInputPartIsStored = AssertNever<
  Exclude<
    Extract<LlmMessage, { role: 'user' }>['content'][number]['kind'],
    StoredInputPart['kind']
  >
>;
type _EveryToolStatusIsStored = AssertNever<
  Exclude<
    Extract<LlmMessage, { role: 'tool' }>['results'][number]['status'],
    Extract<StoredMessage, { role: 'tool' }>['results'][number]['status']
  >
>;

/** Only a response or an assistant message can contain provider evidence.
 *  Tool results, user input and system text already have the stored shape. */
function mapEvidence<E, C>(
  evidence: (value: E) => unknown,
  continuation: (value: C) => unknown,
) {
  return (entry: {
    readonly content: readonly { readonly evidence?: E | null }[];
    readonly usage?: { readonly providerUsage?: E } | null;
    readonly continuation?: C;
  }) => ({
    ...entry,
    content: entry.content.map((part) =>
      part.evidence == null
        ? part
        : { ...part, evidence: evidence(part.evidence) },
    ),
    ...(entry.usage?.providerUsage && {
      usage: {
        ...entry.usage,
        providerUsage: evidence(entry.usage.providerUsage),
      },
    }),
    ...(entry.continuation && {
      continuation: continuation(entry.continuation),
    }),
  });
}
type Evidence = NonNullable<StoredTurn['content'][number]['evidence']>;
const stored = mapEvidence(
  ({ kind, ...data }: { readonly kind: string }) => ({
    kind,
    data: toJsonValue(data),
  }),
  (value: NonNullable<TurnResult['continuation']>) => ({
    kind: value.origin.protocol,
    data: toJsonValue(value),
  }),
);
const live = mapEvidence(
  ({ kind, data }: Evidence) => ({ kind, ...data }),
  ({ data }: Evidence) => data,
);
const storedMessages = (messages: readonly HistoryMessage[]) =>
  messages.map((message) =>
    message.role === 'assistant' ? stored(message) : message,
  );
const readAssistant = Schema.decodeUnknownSync(AssistantMessageSchema);
const liveMessages = (messages: readonly StoredMessage[]): HistoryMessage[] =>
  messages.map((message) =>
    message.role === 'assistant' ? readAssistant(live(message)) : message,
  );

const writeEdit = Schema.decodeUnknownSync(ContextEditPayloadSchema);
const writeMessage = Schema.decodeUnknownSync(ModelMessagePayloadSchema);

/**
 * A run history row as the store keeps it, or why this build cannot store
 * it: a value the gates above cannot see (an embedder's newer llm), named
 * rather than thrown.
 */
export function storedDraft(
  row: RunHistoryDraft,
): Result.Result<WithBlobs<SessionRowDraft>, RunHistoryInconsistent> {
  if (row.type !== 'context.edit' && row.type !== 'model.message')
    return Result.succeed(row);
  return Result.try({
    try: () => {
      if (row.type === 'context.edit')
        return {
          ...row,
          payload: writeEdit({
            ...row.payload,
            messages: storedMessages(row.payload.messages),
          }),
        };
      const p = row.payload;
      const payload =
        p.kind === 'append'
          ? { ...p, messages: storedMessages(p.messages) }
          : p.kind === 'response'
            ? { ...p, turn: stored(p.turn) }
            : p;
      return { ...row, payload: writeMessage(payload) };
    },
    catch: (cause) =>
      new RunHistoryInconsistent({
        reason: 'unreadable-turn',
        detail: `a ${row.type} row this build of the harness cannot store: ${toErrorMessage(cause)}`,
        commit: null,
      }),
  });
}

const messagesSchema = Schema.Array(StoredMessageSchema);
const prepared = Schema.makeFilter(checkPreparedHistory);
/** Check adjacent calls and results in the assembled history. */
export function unpreparedHistory(
  history: readonly HistoryMessage[],
): string | null {
  if (history.length === 0) return 'A request requires at least one message.';
  // Run only the filter. Its AST locates errors in the array without
  // decoding every message a second time after the row boundary.
  const issue = prepared.run(history, messagesSchema.ast, {});
  return issue === undefined ? null : new Schema.SchemaError(issue).message;
}

function livePayload(
  p: typeof ModelMessagePayloadSchema.Type,
): ModelMessagePayload {
  switch (p.kind) {
    case 'retired':
    case 'handed-down':
      return p;
    case 'response':
      return {
        ...p,
        turn: Schema.decodeUnknownSync(TurnResultSchema)(live(p.turn)),
      };
    case 'append':
      return { ...p, messages: liveMessages(p.messages) };
    case 'accepted':
      return {
        ...p,
        origin: Schema.decodeUnknownSync(ModelOriginSchema)(p.origin),
        operation: Schema.decodeUnknownSync(RemoteOperationSchema)(p.operation),
      };
  }
}

function liveRow(row: SessionRow): RunHistoryRow {
  if (row.type === 'context.edit')
    return {
      ...row,
      payload: { ...row.payload, messages: liveMessages(row.payload.messages) },
    };
  if (row.type !== 'model.message') return row;
  return { ...row, payload: livePayload(row.payload) };
}

/** Committed rows as the run state reads them, or the row whose turn this
 *  build of the package cannot read. */
export function runHistoryRows(
  rows: readonly SessionRow[],
): Result.Result<readonly RunHistoryRow[], RunHistoryInconsistent> {
  let at: SessionRow | undefined;
  return Result.try({
    try: () => rows.map((row) => liveRow((at = row))),
    catch: (cause) =>
      new RunHistoryInconsistent({
        reason: 'unreadable-turn',
        detail: `${at?.type} at commit ${at?.commit}: ${toErrorMessage(cause)}`,
        commit: at?.commit ?? null,
      }),
  });
}

/* ------------------------------------------------- media at the boundary */
// The history holds a media part by its blob address, so every reader of the
// rows, a window's replay, a resume, a child's history query, sees an address
// and never the bytes. The loop addresses the bytes it appends here, the
// invocation resolves addresses here, once per request, right before the
// provider call, and the recorded-request check turns the bytes a turn sent
// back into addresses to compare them with the rows.

type ProviderMessage = typeof MessageSchema.Type;
/** A message the loop appends: its media parts with their bytes (the
 *  package's), by address (the history's), or both. */
export type AppendedMessage = InputMessage<InputPart | StoredInputPart>;

type InputMessage<Part> =
  | { readonly role: 'user'; readonly content: readonly Part[] }
  | {
      readonly role: 'tool';
      readonly results: readonly {
        readonly callOrdinal: number;
        readonly status: 'success' | 'error';
        readonly content: readonly Part[];
      }[];
    }
  | Exclude<HistoryMessage, { readonly role: 'user' | 'tool' }>;

/** Convert only the input parts. A user message's edit marker stays in
 *  history and never enters a request. */
function mapInputs<A, B>(
  messages: readonly InputMessage<A>[],
  convert: (part: A) => B,
): InputMessage<B>[] {
  return messages.map((message) => {
    switch (message.role) {
      case 'user':
        return { role: 'user', content: message.content.map(convert) };
      case 'tool':
        return {
          role: 'tool',
          results: message.results.map((entry) => ({
            ...entry,
            content: entry.content.map(convert),
          })),
        };
      case 'assistant':
      case 'system':
        return message;
      default:
        return absurd(message);
    }
  });
}

/** The addresses a fork links and a request resolves, in first-use order. */
export function mediaDigests(messages: readonly HistoryMessage[]): string[] {
  const digests = new Set<string>();
  const collect = (parts: readonly StoredInputPart[]) => {
    for (const part of parts)
      if (part.kind !== 'text') digests.add(part.digest);
  };
  for (const message of messages) {
    if (message.role === 'user') collect(message.content);
    if (message.role === 'tool')
      for (const entry of message.results) collect(entry.content);
  }
  return [...digests];
}

/** `messages` with each media part's bytes replaced by their address, and
 *  the blobs the row stores (bytes in hand) or links (already by address). */
export function addressedMessages(messages: readonly AppendedMessage[]): {
  readonly messages: readonly HistoryMessage[];
  readonly blobs: readonly DraftBlob[];
} {
  const blobs = rowBlobs();
  const addressed = (part: InputPart | StoredInputPart): StoredInputPart => {
    if (part.kind === 'text') return part;
    if ('digest' in part) {
      blobs.link(part.digest);
      return part;
    }
    const { base64, ...rest } = part;
    return { ...rest, digest: blobs.store(base64) };
  };
  return {
    messages: mapInputs(messages, addressed),
    blobs: blobs.values(),
  };
}

/** A prepared request and the committed history it represents. */
export interface PreparedMessages {
  readonly history: readonly HistoryMessage[];
  readonly messages: readonly ProviderMessage[];
}

/**
 * Resolve every media address through the log on every attempt. Each read
 * checks the actual bytes against the digest, even for an unchanged prefix.
 * Appending preserves the history entries, so the model can take its own
 * immutable input again and only the new entries need converting.
 */
export const providerMessages = <E>(
  messages: readonly HistoryMessage[],
  read: (digests: readonly string[]) => Effect.Effect<StoredBlobs, E>,
  previous?: PreparedMessages,
): Effect.Effect<readonly ProviderMessage[], E> =>
  Effect.map(read(mediaDigests(messages)), (texts) => {
    const prefix =
      previous &&
      previous.history.length === previous.messages.length &&
      previous.history.every((entry, index) => entry === messages[index])
        ? previous.messages
        : undefined;
    if (prefix?.length === messages.length) return prefix;
    const added = mapInputs(
      prefix ? messages.slice(prefix.length) : messages,
      (part) =>
        part.kind === 'text'
          ? part
          : {
              kind: part.kind,
              mimeType: part.mimeType,
              base64: texts(part.digest),
            },
    );
    return prefix ? prefix.concat(added) : added;
  });
