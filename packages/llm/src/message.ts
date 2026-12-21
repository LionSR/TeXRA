// Third-party imports
import { Effect, Schema, Struct } from 'effect';

// Local imports - canonical protocol binding
import {
  CountSchema,
  TurnProtocolSchema,
  ModelOriginSchema,
  sameModelOrigin,
  type ModelOrigin,
  PositiveIntSchema,
} from './protocol.js';
import { invalidRequest, ModelError } from './errors.js';

const TextPartSchema = Schema.Struct({
  kind: Schema.Literal('text'),
  text: Schema.String,
});

const INVALID_BASE64 = /[^A-Za-z0-9+/=]/;

/** Media inputs and uploads accept the same padded base64. After an '='
 * only one optional final '=' is allowed. Look for violations without
 * decoding the bytes, keeping Effect's diagnostics and JSON Schema. */
export const MediaBase64Schema = Schema.String.check(
  Schema.makeFilter((text: string) => {
    if (text.length % 4 !== 0 || INVALID_BASE64.test(text)) return false;
    const padding = text.indexOf('=');
    return (
      padding === -1 ||
      padding === text.length - 1 ||
      (padding === text.length - 2 && text.endsWith('='))
    );
  }, Schema.isBase64().annotations),
);

const MediaFields = {
  mimeType: Schema.NonEmptyString,
  // Encoding validity is distinct from a provider accepting the captured bytes.
  base64: MediaBase64Schema,
};
// One literal per member lets Effect select the branch by kind, even
// for text. Invalid text then reports only the error in the text part.
const InputPartSchema = Schema.Union([
  TextPartSchema,
  ...Schema.Literals(['image', 'audio', 'video', 'document']).members.map(
    (kind) => Schema.Struct({ ...MediaFields, kind }),
  ),
]);

// The turn contract spells efforts in its own literals, not llm-zoo's
// `ReasoningEffort` enum; the enum is checked against them by assignment in
// the configuration builders (`api/configuration.ts`).
export const ReasoningEffortLevelSchema = Schema.Literals([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
]);

/**
 * The reasoning a Responses turn ran under, which a request changes with a
 * `configuration_update` item rather than its own `reasoning` so the
 * reasoning before it stays valid. Pro mode takes no such item, so it never
 * appears here.
 */
export const ResponsesReasoningSettingSchema = Schema.Struct({
  effort: Schema.NullOr(ReasoningEffortLevelSchema),
  mode: Schema.NullOr(Schema.Literal('persistent')),
});

// The hosted clock and deadline belong to the reasoning history. Replaying
// them in order preserves the cutoff when a stored response is unavailable.
export const ResponsesTimingSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('reasoning_deadline'),
    id: Schema.NonEmptyString,
    deadline: Schema.NonEmptyString,
    reason: Schema.Literals(['activated', 'turn_start', 'updated']),
  }),
  Schema.Struct({
    type: Schema.Literal('current_time_reminder'),
    id: Schema.NonEmptyString,
    current_time: Schema.NonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal('clock_call'),
    id: Schema.NonEmptyString,
    call_id: Schema.NonEmptyString,
  }),
  Schema.Struct({
    type: Schema.Literal('clock_call_output'),
    id: Schema.NonEmptyString,
    call_id: Schema.NonEmptyString,
    output: Schema.NonEmptyString,
  }),
]);

const EvidenceStatusSchema = Schema.Literals(['completed', 'incomplete']);
const MessagePartSchema = Schema.Struct({
  kind: Schema.Literal('message'),
  content: Schema.Array(
    Schema.Union([
      TextPartSchema,
      Schema.Struct({ kind: Schema.Literal('refusal'), text: Schema.String }),
    ]),
  ),
  evidence: Schema.optional(
    Schema.Struct({
      kind: Schema.Literal('openai-responses-message'),
      itemId: Schema.NonEmptyString,
      status: EvidenceStatusSchema,
      phase: Schema.optional(
        Schema.NullOr(Schema.Literals(['commentary', 'final_answer'])),
      ),
    }),
  ),
});
const LocalCallPartSchema = Schema.Struct({
  kind: Schema.Literal('local-call'),
  providerCallId: Schema.NonEmptyString,
  name: Schema.NonEmptyString,
  /**
   * The provider's exact returned bytes, the one carrier of the arguments.
   * A JSON.parse then JSON.stringify round trip is not byte exact (it
   * truncates integers past 2^53, rewrites 1.0 as 1, collapses duplicate
   * keys and reorders integer-like keys), so the parse is never stored;
   * codecs parse these bytes where a request is lowered.
   */
  argumentsText: Schema.String,
  evidence: Schema.optional(
    Schema.Struct({
      kind: Schema.Literal('openai-responses-function-call'),
      itemId: Schema.optional(Schema.NonEmptyString),
      status: Schema.optional(Schema.Literal('completed')),
    }),
  ),
});

const OutputPartSchema = Schema.Union([
  MessagePartSchema,
  Schema.Struct({
    kind: Schema.Literal('reasoning'),
    summary: Schema.Array(TextPartSchema),
    content: Schema.optional(Schema.Array(TextPartSchema)),
    evidence: Schema.NullOr(
      Schema.Union([
        Schema.Struct({
          kind: Schema.Literal('google-interactions-thought-signature'),
          signature: Schema.NonEmptyString,
        }),
        Schema.Struct({
          kind: Schema.Literal('openai-responses-timing'),
          item: ResponsesTimingSchema,
        }),
        // No output item: the setting the response ran under, recorded on
        // the first response of a conversation and on each one that changed
        // it, so a later request rebuilds the same updates in the same places.
        Schema.Struct({
          kind: Schema.Literal('openai-responses-reasoning-setting'),
          setting: ResponsesReasoningSettingSchema,
        }),
        Schema.Struct({
          kind: Schema.Literal('openai-responses-reasoning'),
          itemId: Schema.NonEmptyString,
          // Missing, null and exact opaque bytes have distinct wire meanings.
          encryptedContent: Schema.optional(Schema.NullOr(Schema.String)),
          status: Schema.optional(EvidenceStatusSchema),
        }),
        Schema.Struct({
          kind: Schema.Literal('anthropic-thinking-signature'),
          signature: Schema.String,
        }),
        Schema.Struct({
          kind: Schema.Literal('anthropic-redacted-thinking'),
          data: Schema.String,
        }),
      ]),
    ),
  }),
  LocalCallPartSchema,
]);

export const ContentSchema = Schema.Array(OutputPartSchema);
export function responseItemId({
  evidence,
}: typeof OutputPartSchema.Type): string | undefined {
  if (evidence?.kind === 'openai-responses-timing') return evidence.item.id;
  return evidence != null && 'itemId' in evidence ? evidence.itemId : undefined;
}

/** The protocol each kind of part evidence belongs to: a part carries it
 *  back only to the protocol that wrote it. */
const EVIDENCE_PROTOCOL = Object.freeze({
  'google-interactions-thought-signature': 'google-interactions',
  'openai-responses-message': 'openai-responses',
  'openai-responses-timing': 'openai-responses',
  'openai-responses-reasoning-setting': 'openai-responses',
  'openai-responses-reasoning': 'openai-responses',
  'openai-responses-function-call': 'openai-responses',
  'anthropic-thinking-signature': 'anthropic-messages',
  'anthropic-redacted-thinking': 'anthropic-messages',
} as const satisfies Record<string, typeof TurnProtocolSchema.Type>);

/** The schema issues in a turn's content against its origin: foreign
 *  evidence, malformed signed thinking, repeated item or call ids. */
export function validateAssistantContent(
  origin: ModelOrigin | null,
  content: typeof ContentSchema.Type,
): Schema.FilterIssue[] {
  const issues: Schema.FilterIssue[] = [];
  const seen =
    content.length < 2
      ? undefined
      : { calls: new Set<string>(), items: new Set<string>() };
  for (const [index, part] of content.entries()) {
    const evidence = part.evidence;
    if (
      evidence != null &&
      origin?.protocol !== EVIDENCE_PROTOCOL[evidence.kind]
    ) {
      issues.push({
        path: ['content', index],
        issue:
          'Provider content evidence requires its original protocol binding.',
      });
    }
    if (
      part.kind === 'reasoning' &&
      ((evidence?.kind === 'anthropic-thinking-signature' &&
        (part.summary.length !== 0 || part.content?.length !== 1)) ||
        (evidence?.kind === 'anthropic-redacted-thinking' &&
          (part.summary.length !== 0 || part.content !== undefined)))
    ) {
      issues.push({
        path: ['content', index],
        issue:
          'Signed thinking preserves one exact returned text field; redacted thinking keeps its content in provider evidence.',
      });
    }
    if (!seen) continue;
    const id = responseItemId(part);
    if (id !== undefined) {
      if (seen.items.has(id)) {
        issues.push({
          path: [
            'content',
            index,
            'evidence',
            ...(evidence?.kind === 'openai-responses-timing'
              ? ['item', 'id']
              : ['itemId']),
          ],
          issue: 'Provider item IDs must be distinct within one response.',
        });
      }
      seen.items.add(id);
    }
    if (part.kind !== 'local-call') continue;
    if (seen.calls.has(part.providerCallId)) {
      issues.push({
        path: ['content', index, 'providerCallId'],
        issue: 'Provider call IDs must be distinct within one response.',
      });
    }
    seen.calls.add(part.providerCallId);
  }
  return issues;
}

/** The assistant message: a turn's content with its origin. */
export const AssistantMessageSchema = Schema.Struct({
  role: Schema.Literal('assistant'),
  /** `null` when no model produced the content (a handed-down call). */
  origin: Schema.NullOr(ModelOriginSchema),
  content: ContentSchema,
}).check(
  Schema.makeFilter((message) =>
    validateAssistantContent(message.origin, message.content),
  ),
);
/** The content one turn produced, stamped with the turn's origin. */
export type AssistantMessage = typeof AssistantMessageSchema.Type;

/**
 * What `message` says of the hosted reasoning deadline: the part that set
 * one still running at the message's end, `'ended'` when the message closes
 * every earlier deadline (it carries a final answer, or its protocol hosts
 * no deadline), and `undefined` when it says nothing, so the message before
 * it decides. A history edit that drops the stored response replays the
 * deadline part alone, under the message's origin, to keep the cutoff.
 */
export function hostedDeadline(
  message: AssistantMessage,
): AssistantMessage['content'][number] | 'ended' | undefined {
  if (message.origin?.protocol !== 'openai-responses') return 'ended';
  for (const part of message.content.toReversed()) {
    if (
      part.evidence?.kind === 'openai-responses-message' &&
      part.evidence.phase === 'final_answer'
    )
      return 'ended';
    if (
      part.evidence?.kind === 'openai-responses-timing' &&
      part.evidence.item.type === 'reasoning_deadline'
    )
      return part;
  }
  return undefined;
}

/** One message of the history a turn sends (user, assistant, tool, system). */
export const MessageSchema = Schema.Union([
  Schema.Struct({
    role: Schema.Literal('user'),
    content: Schema.Array(InputPartSchema).check(Schema.isMinLength(1)),
  }),
  AssistantMessageSchema,
  Schema.Struct({
    role: Schema.Literal('tool'),
    results: Schema.Array(
      Schema.Struct({
        callOrdinal: CountSchema,
        status: Schema.Literals(['success', 'error']),
        content: Schema.Array(InputPartSchema),
      }),
    ).check(Schema.isMinLength(1)),
  }),
  /** An instruction the run's context adds mid-conversation, after the
   *  system text its requests freeze: sent as the protocol's own system
   *  message where the binding takes one, otherwise as `systemUpdateText`. */
  Schema.Struct({
    role: Schema.Literal('system'),
    text: Schema.NonEmptyString,
  }),
]);

/** A mid-conversation system message as the user text any protocol takes. */
export const systemUpdateText = (text: string): string =>
  `<system-update>\n${text}\n</system-update>`;

/** What the prepared-history rules read of an entry: its role, an
 *  assistant's local calls and a tool group's ordinals. Over any input-part
 *  shape, so a store that holds media by address checks the same rules. */
export type PreparedHistoryEntry =
  | { readonly role: 'user' | 'system' }
  | {
      readonly role: 'assistant';
      readonly content: readonly { readonly kind: string }[];
    }
  | {
      readonly role: 'tool';
      readonly results: readonly { readonly callOrdinal: number }[];
    };
/** The history a turn sends: each assistant's local calls answered by the
 *  next message, in call order. Only the next request needs them answered.
 *  Returns the schema issues found, one per offending message. */
export function checkPreparedHistory(
  messages: readonly PreparedHistoryEntry[],
): Schema.FilterIssue[] {
  const issues: Schema.FilterIssue[] = [];
  let expectedToolIndex = -1;
  for (const [index, message] of messages.entries()) {
    if (message.role === 'assistant') {
      const calls = message.content.reduce(
        (count, part) => (part.kind === 'local-call' ? count + 1 : count),
        0,
      );
      if (calls === 0) continue;
      expectedToolIndex = index + 1;
      const results = messages[expectedToolIndex];
      if (
        results?.role !== 'tool' ||
        results.results.length !== calls ||
        !results.results.every(
          (result, ordinal) => result.callOrdinal === ordinal,
        )
      ) {
        issues.push({
          path: [index],
          issue:
            'Every local call requires one adjacent, complete, ordinal-ordered tool-result group before another generation.',
        });
      }
    } else if (message.role === 'tool' && index !== expectedToolIndex) {
      issues.push({
        path: [index],
        issue:
          'Tool results require an immediately preceding calling assistant.',
      });
    }
  }
  return issues;
}

/** The history a turn sends, under the prepared-history rules. */
export const PreparedHistorySchema = Schema.Array(MessageSchema).check(
  Schema.isMinLength(1),
  Schema.makeFilter(checkPreparedHistory),
);
type HistoryMessage = typeof MessageSchema.Type;

/** A tool message of the history. */
type ToolMessage = Extract<HistoryMessage, { readonly role: 'tool' }>;

/** A local call and the result that answers it. */
interface AnsweredCall {
  readonly call: typeof LocalCallPartSchema.Type;
  readonly result: ToolMessage['results'][number];
}

/** A history entry as a codec lowers it: a tool entry carries each result
 *  with the call it answers. */
type LowerableMessage =
  | Exclude<HistoryMessage, ToolMessage>
  | { readonly role: 'tool'; readonly answered: readonly AnsweredCall[] };

/** The content of what another model of the turn's protocol wrote, as the
 *  turn's model can take it: no reasoning, item ids or refusal marking. */
function plainContent(
  message: Extract<HistoryMessage, { readonly role: 'assistant' }>,
): typeof message.content {
  return message.content.flatMap((part): (typeof message.content)[number][] => {
    if (part.kind === 'reasoning') return [];
    const { evidence: _, ...plain } = part;
    if (plain.kind === 'local-call') return [plain];
    return [
      {
        ...plain,
        content: plain.content.map(({ text }) => ({
          kind: 'text' as const,
          text,
        })),
      },
    ];
  });
}

/**
 * The history every codec lowers for a turn bound to `turn`, from entry
 * `from` on (the entries before it are a stored continuation's):
 *
 * - each tool entry's results are paired with the calls they answer, the
 *   local calls of the assistant entry before it by `callOrdinal` (the
 *   pairing `checkPreparedHistory` requires); a result that answers no call
 *   is an invalid request;
 * - an assistant entry with no content is dropped, and the user entries it
 *   separated are joined;
 * - what another model of the turn's own protocol wrote (a mid-run model
 *   switch) replays as plain content, without that model's reasoning, item
 *   ids or refusal marking, none of which the new model can take. An
 *   assistant entry that leaves nothing is dropped, and the user entries it
 *   separated are joined;
 * - what another protocol wrote, or no model, replays only as plain text
 *   and calls: a reasoning part or provider evidence there is an invalid
 *   request, so a codec sees reasoning and evidence only from the turn's
 *   own origin.
 *
 * Below the resolved turn, so the recorded request is not what changes.
 */
export const replayableHistory = Effect.fn('llm.replayableHistory')(function* (
  messages: readonly HistoryMessage[],
  turn: ModelOrigin,
  from = 0,
): Effect.fn.Return<readonly LowerableMessage[], ModelError> {
  const out: LowerableMessage[] = [];
  let joined: (typeof InputPartSchema.Type)[] | undefined;
  let dropped = false;
  for (let index = from; index < messages.length; index++) {
    const message = messages[index];
    let next: LowerableMessage;
    if (message.role === 'tool') {
      const previous = messages[index - 1];
      const calls =
        previous?.role === 'assistant'
          ? previous.content.filter((part) => part.kind === 'local-call')
          : [];
      const answered: AnsweredCall[] = [];
      for (const result of message.results) {
        const call = calls[result.callOrdinal];
        if (call === undefined)
          return yield* invalidRequest(
            'A tool result answers no local call of the assistant message before it.',
          );
        answered.push({ call, result });
      }
      next = { role: 'tool', answered };
    } else if (message.role === 'assistant' && message.content.length === 0) {
      // A reply that ended with no content says nothing to replay.
      dropped = true;
      continue;
    } else if (
      message.role === 'assistant' &&
      !sameModelOrigin(message.origin, turn)
    ) {
      if (message.origin?.protocol !== turn.protocol) {
        if (
          message.content.some(
            (part) => part.kind === 'reasoning' || part.evidence != null,
          )
        )
          return yield* invalidRequest(
            'Content another protocol wrote replays only as plain text and calls, without its reasoning or provider evidence.',
          );
        next = message;
      } else {
        const content = plainContent(message);
        dropped = content.length === 0;
        if (dropped) continue;
        next = { ...message, content };
      }
    } else next = message;
    const previous = out.at(-1);
    if (dropped && next.role === 'user' && previous?.role === 'user') {
      // Only a dropped assistant joins its neighbours. Copy the first
      // user's parts once even when several such replies disappear.
      if (joined === undefined) {
        joined = [...previous.content];
        out[out.length - 1] = { role: 'user', content: joined };
      }
      for (const part of next.content) joined.push(part);
    } else {
      joined = undefined;
      out.push(next);
    }
    dropped = false;
  }
  return out;
});
const PrefixSchema = Schema.Struct({
  coveredMessages: PositiveIntSchema,
  prefixFingerprint: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export const GoogleContinuationSchema = PrefixSchema.mapFields(
  Struct.assign({
    origin: ModelOriginSchema.mapFields(
      Struct.assign({
        protocol: Schema.Literal('google-interactions'),
      }),
    ),
    anchor: Schema.Struct({
      interactionId: Schema.NonEmptyString,
      coveredSteps: PositiveIntSchema,
    }),
  }),
);
const ResponsesAnchorSchema = Schema.Struct({
  responseId: Schema.NonEmptyString,
  coveredItems: CountSchema,
});
export const ResponsesContinuationSchema = PrefixSchema.mapFields(
  Struct.assign({
    origin: ModelOriginSchema.mapFields(
      Struct.assign({
        protocol: Schema.Literal('openai-responses'),
      }),
    ),
    anchor: ResponsesAnchorSchema,
  }),
);
/** Provider acceleration of an exact prefix, never the conversation authority. */
export const ContinuationSchema = Schema.Union([
  GoogleContinuationSchema,
  ResponsesContinuationSchema,
]);
/** {@link ContinuationSchema}'s value. */
export type Continuation = typeof ContinuationSchema.Type;
