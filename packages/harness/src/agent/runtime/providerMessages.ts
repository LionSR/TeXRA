/**
 * The history's media at the provider boundary. The history holds a media
 * part by its blob address, so every reader of the rows, a window's replay,
 * a resume, a child's history query, sees an address and never the bytes.
 * The loop addresses the bytes it appends here, and an invocation resolves
 * addresses here, once per request, right before the provider call.
 */
import { Effect, Schema, absurd } from 'effect';

import {
  checkPreparedHistory,
  type InputPart,
  type MessageSchema,
} from '@texra-ai/llm';
import {
  type HistoryMessage,
  HistoryMessageSchema,
  type StoredInputPart,
} from '@shared/schemas';
import { type DraftBlob, mediaDigests } from '@shared/session/historyTurns';
import type { RunState } from '@shared/session/runState';
import type { StoredBlobs } from '@shared/session/database';
import { rowBlobs } from '@common/storage/textBlob';

const historySchema = Schema.Array(HistoryMessageSchema);
const prepared = Schema.makeFilter(checkPreparedHistory);
/** Check adjacent calls and results in the assembled history. */
export function unpreparedHistory(
  history: readonly HistoryMessage[],
): string | null {
  if (history.length === 0) return 'A request requires at least one message.';
  // Run only the filter. Its AST locates errors in the array without
  // decoding every message a second time after the row boundary.
  const issue = prepared.run(history, historySchema.ast, {});
  return issue === undefined ? null : new Schema.SchemaError(issue).message;
}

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
  prefix: readonly InputMessage<B>[] = [],
): InputMessage<B>[] {
  const mapped = [...prefix];
  for (const message of messages.slice(prefix.length)) {
    switch (message.role) {
      case 'user':
        mapped.push({ role: 'user', content: message.content.map(convert) });
        break;
      case 'tool':
        mapped.push({
          role: 'tool',
          results: message.results.map((entry) => ({
            ...entry,
            content: entry.content.map(convert),
          })),
        });
        break;
      case 'assistant':
      case 'system':
        mapped.push(message);
        break;
      default:
        return absurd(message);
    }
  }
  return mapped;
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

/**
 * Resolve every media address through the log on every attempt. Each read
 * checks the actual bytes against the digest, even for an unchanged prefix.
 * Appending preserves the history entries, so the model can take its own
 * immutable input again and only the new entries need converting.
 */
export const providerMessages = <E>(
  { messages, messageStats }: Pick<RunState, 'messages' | 'messageStats'>,
  read: (digests: readonly string[]) => Effect.Effect<StoredBlobs, E>,
  prefix?: readonly ProviderMessage[],
): Effect.Effect<readonly ProviderMessage[], E> =>
  Effect.map(read(mediaDigests(messageStats)), (texts) => {
    if (prefix?.length === messages.length) return prefix;
    return mapInputs(
      messages,
      (part) =>
        part.kind === 'text'
          ? part
          : {
              kind: part.kind,
              mimeType: part.mimeType,
              base64: texts(part.digest),
            },
      prefix,
    );
  });
