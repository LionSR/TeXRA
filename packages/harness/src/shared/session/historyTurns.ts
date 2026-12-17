/**
 * The run-history rows in the loop's terms. A stored `model.message` or
 * `context.edit` carries the storage-owned turn and history shapes
 * (`storedTurn.ts`); the loop authors, and the run state reads, the same rows
 * with the `@texra-ai/llm` values it works in. `RunHistory` converts between
 * the two, so nothing above it sees a
 * stored turn and nothing below it sees a package type.
 */
// Third-party imports
import { HashMap } from 'effect';

// Local imports
import type {
  ContextEditPayloadSchema,
  ModelMessagePayloadSchema,
  SessionRow,
  StoredInputPart,
  StoredMessage,
} from '@shared/schemas';
import type {
  AssistantMessage,
  ModelOrigin,
  RemoteOperation,
  TurnResult,
} from '@texra-ai/llm';

/**
 * One entry of the history the run state holds: the stored user, tool and
 * system messages, whose media parts are blob addresses, and the assistant
 * message in the package's terms. The invocation resolves the addresses into
 * the package's input parts right before the provider call
 * (`agent/runtime/providerMessages.ts`).
 */
export type HistoryMessage =
  | Exclude<StoredMessage, { readonly role: 'assistant' }>
  | AssistantMessage;

/**
 * What one media part adds to the estimate. History holds a part by its
 * address alone, with no size, page count or duration, so every kind counts
 * as one image, sized from provider figures:
 * - image: providers scale an image down to a fixed budget. Anthropic counts
 *   about width × height / 750 tokens and scales an image over about 1.15
 *   megapixels down, so one costs at most about 1,600.
 * - document: a PDF is sent as an image of each page plus the page's text,
 *   1,500 to 3,000 tokens a page on Anthropic. With no page count it counts
 *   as one page, so a long PDF counts for far less than it costs. A PDF sent
 *   as page images instead counts per page, as images.
 * - audio and video: they cost more the longer they run (Gemini counts 32
 *   tokens a second of audio). With no length, they count as one image.
 * A provider's count holds the media its request carried: while there is
 * one, only the parts after it are estimated.
 */
const MEDIA_PART_TOKENS = 1_600;

/** Keep quarter tokens until the whole range has been counted. Rounding
 *  per message would make an estimate depend on how the input was split. */
interface MessageStats {
  readonly total: number;
  readonly afterAssistant: number;
  /** Position of each distinct address in order of first use. */
  readonly media: HashMap.HashMap<string, number>;
}

/** Only model calls and forks need the complete list. Older snapshots
 *  share the unchanged parts of the map as messages arrive. */
export function mediaDigests({ media }: MessageStats): readonly string[] {
  const digests: string[] = [];
  // Hash order can visit a high index first. Allocate the final length once.
  digests.length = HashMap.size(media);
  for (const [digest, index] of media) digests[index] = digest;
  return digests;
}

/** Measure the messages being appended. If a provider omits usage, the
 *  full estimate is needed again, even if the previous turn had a count. */
export function measureMessages(
  messages: readonly HistoryMessage[],
  previous?: MessageStats,
): MessageStats {
  let total = previous?.total ?? 0;
  let afterAssistant = previous?.afterAssistant ?? 0;
  let media = previous?.media ?? HashMap.empty<string, number>();
  const inputs = (parts: readonly StoredInputPart[]) => {
    for (const part of parts) {
      if (part.kind === 'text') total += part.text.length / 4;
      else {
        total += MEDIA_PART_TOKENS;
        if (!HashMap.has(media, part.digest))
          media = HashMap.set(media, part.digest, HashMap.size(media));
      }
    }
  };
  for (const message of messages) {
    const before = total;
    switch (message.role) {
      case 'system':
        total += message.text.length / 4;
        break;
      case 'user':
        inputs(message.content);
        break;
      case 'tool':
        for (const result of message.results) inputs(result.content);
        break;
      case 'assistant':
        for (const part of message.content) {
          if (part.kind === 'local-call')
            total += part.argumentsText.length / 4;
          else if (part.kind === 'message') {
            for (const piece of part.content) total += piece.text.length / 4;
          }
        }
        afterAssistant = 0;
        continue;
    }
    afterAssistant += total - before;
  }
  return { total, afterAssistant, media };
}

/** The base64 text of a media part or attachment. Its address is the
 *  SHA-256 digest of `JSON.stringify(text)` in UTF-8. Omit `text` to link
 *  an existing blob to the row. Only the address enters the committed row. */
export interface DraftBlob {
  readonly digest: string;
  readonly text?: string;
}
/** A draft with the blobs it stores or links. */
export type WithBlobs<Draft> = Draft & {
  readonly blobs?: readonly DraftBlob[];
};

type Replace<T, R> = T extends unknown ? Omit<T, keyof R> & R : never;
type StoredPayload<K> = Extract<
  typeof ModelMessagePayloadSchema.Type,
  { kind: K }
>;

export type ModelMessagePayload =
  | Replace<
      StoredPayload<'accepted'>,
      { readonly operation: RemoteOperation; readonly origin: ModelOrigin }
    >
  | StoredPayload<'retired'>
  | Replace<StoredPayload<'response'>, { readonly turn: TurnResult }>
  | StoredPayload<'handed-down'>
  | Replace<
      StoredPayload<'append'>,
      { readonly messages: readonly HistoryMessage[] }
    >;

type ContextEditPayload = Replace<
  typeof ContextEditPayloadSchema.Type,
  { readonly messages: readonly HistoryMessage[] }
>;

/** A row with its model payload in the package's terms; any other row as
 *  stored. A draft (no `commit` yet) may carry the blobs it stores. */
export type Live<Row> = Row extends { readonly commit: number }
  ? LiveRow<Row>
  : WithBlobs<LiveRow<Row>>;
type LiveRow<Row> = Row extends { readonly type: 'model.message' }
  ? Replace<Row, { readonly payload: ModelMessagePayload }>
  : Row extends { readonly type: 'context.edit' }
    ? Replace<Row, { readonly payload: ContextEditPayload }>
    : Row;

/** A committed row as the run state reads it. */
export type RunHistoryRow = Live<SessionRow>;
