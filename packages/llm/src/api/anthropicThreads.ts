// Node imports
import { createHash, type Hash } from 'node:crypto';

// Third-party imports
import { APIError } from '@anthropic-ai/sdk';
import { Clock, Effect, type Scope } from 'effect';

// Local imports - canonical model contract
import type { TurnResult } from '../turn.js';
import type { ModelError } from '../errors.js';
import { anchorResponseId } from './continuation.js';
import type { Stream } from '@anthropic-ai/sdk/core/streaming';
import type {
  MessageCreateParamsStreaming,
  MessageParam,
  RawMessageStreamEvent,
} from '@anthropic-ai/sdk/resources/messages';
import type {
  BetaMessageThreadParam,
  BetaRawMessageStreamEvent,
} from '@anthropic-ai/sdk/resources/beta/messages';

/*
 * Message threads (beta): the server holds a conversation between turns, so
 * a turn that extends the previous request and its response sends only its
 * new messages and the previous response's id.
 * https://platform.claude.com/docs/en/build-with-claude/message-threads
 */
// The server keeps a thread 5 minutes after its last stored response; the
// margin covers the time between storing and the next request leaving.
const THREAD_LIFETIME_MS = 270_000;
// Each entry is one live conversation on this binding (a run and its
// concurrent turns), so a handful is the working set.
const MAX_THREADS = 16;

/**
 * How a rejected threaded request recovers, from the API error's code:
 * `replay` and `not-found` send the full conversation as a new thread,
 * `unsupported` sends it without one. The API rejects these before the
 * model runs, so nothing was generated or billed. A fingerprint mismatch
 * means a field the thread holds fixed differs from its create; the API's
 * remedy for that is a new thread, which the replay is.
 */
function threadRejection(
  error: ModelError,
): 'replay' | 'not-found' | 'unsupported' | null {
  if (!(error.cause instanceof APIError)) return null;
  switch (error.cause.errorCode) {
    case 'thread_not_found':
      return 'not-found';
    case 'thread_fingerprint_mismatch':
    case 'thread_already_continued':
    case 'thread_continue_in_flight':
      return 'replay';
    case 'thread_unsupported_request':
      return 'unsupported';
    default:
      return null;
  }
}

/**
 * How a request went out, and so how its conversation's next one goes: on a
 * thread (`replayed` when it was a full create after a lost thread), or
 * whole once the API could not store the conversation.
 */
type Mode =
  | { readonly threaded: true; readonly replayed: boolean }
  | { readonly threaded: false };

/** A conversation's last response, and how its next request goes out. */
interface StoredThread {
  readonly responseId: string;
  readonly mode: Mode;
  /** How many lowered messages the conversation holds, its response included. */
  readonly length: number;
  readonly expiresAtMs: number;
}

/** An SDK event stream, plain or beta: the codec reads either. */
export type SdkSource =
  | Stream<RawMessageStreamEvent>
  | Stream<BetaRawMessageStreamEvent>;

/**
 * The threads one binding holds. Only Anthropic's own API takes them: a
 * compatible endpoint that ignored the thread would answer a continue
 * without the history. A response id continues once, so taking a thread
 * removes it; the response that continuation produces is stored next.
 */
export function messageThreads(options: {
  /** Whether the endpoint is Anthropic's own. */
  readonly official: boolean;
  /** Sends `body`, on `thread` when one is named. */
  readonly open: (
    body: MessageCreateParamsStreaming,
    thread?: BetaMessageThreadParam,
  ) => Effect.Effect<SdkSource, ModelError, Scope.Scope>;
  /** Lower only the assistant's reply, exactly as a later request will send it. */
  readonly assistantMessage: (
    content: TurnResult['content'],
  ) => Effect.Effect<MessageParam, ModelError>;
}) {
  const live = new Map<string, StoredThread>();
  let supported = options.official;
  const prune = (nowMs: number) => {
    for (const [key, stored] of live)
      if (stored.expiresAtMs <= nowMs) live.delete(key);
  };
  const fingerprints = new WeakMap<
    MessageCreateParamsStreaming,
    { fixed: string; digest: Hash }
  >();
  const take = (
    body: MessageCreateParamsStreaming,
    prefix: MessageCreateParamsStreaming | undefined,
    nowMs: number,
  ) => {
    prune(nowMs);
    // Each fixed body and each message is a JSON object. Take a digest at
    // every live prefix length in one pass, leaving the full request ready
    // to extend with the answer. Only the output limit and stops may vary.
    const fixed = JSON.stringify({
      ...body,
      max_tokens: null,
      stop_sequences: null,
      messages: null,
    });
    const prefixes = new Map<number, string | undefined>();
    for (const { length } of live.values()) prefixes.set(length, undefined);
    // An earlier live thread must still get the first chance to match.
    const prior = prefix && fingerprints.get(prefix);
    const start = prefix?.messages.length ?? 0;
    const reuse =
      prior &&
      prior.fixed === fixed &&
      [...prefixes.keys()].every((length) => length >= start);
    const digest = reuse
      ? prior.digest.copy()
      : createHash('sha256').update(fixed);
    for (let index = reuse ? start : 0; index < body.messages.length; index++) {
      if (prefixes.has(index)) prefixes.set(index, digest.copy().digest('hex'));
      digest.update(JSON.stringify(body.messages[index]));
    }
    fingerprints.set(body, { fixed, digest: digest.copy() });
    const length = body.messages.length + 1;
    // Keep the first matching thread, even when two prefix lengths match.
    for (const [key, stored] of live) {
      if (prefixes.get(stored.length) !== key) continue;
      live.delete(key);
      return { digest, length, stored };
    }
    return { digest, length, stored: undefined };
  };
  const store = Effect.fnUntraced(function* (
    request: ReturnType<typeof take> | undefined,
    result: TurnResult,
    mode: Mode,
  ) {
    const responseId = anchorResponseId(result);
    if (!supported || !request || responseId === null) return result;
    // An upload may have changed a file id while the request was in flight.
    // Continue the digest of the bytes actually sent.
    const reply = yield* options.assistantMessage(result.content);
    const key = request.digest.update(JSON.stringify(reply)).digest('hex');
    const nowMs = yield* Clock.currentTimeMillis;
    prune(nowMs);
    live.set(key, {
      responseId,
      mode,
      length: request.length,
      expiresAtMs: nowMs + THREAD_LIFETIME_MS,
    });
    // Insertion order is age order: drop the oldest past the cap.
    for (const oldest of live.keys()) {
      if (live.size <= MAX_THREADS) break;
      live.delete(oldest);
    }
    return result;
  });

  return Effect.fnUntraced(function* (
    body: MessageCreateParamsStreaming,
    prefix: MessageCreateParamsStreaming | undefined,
    fork: boolean,
  ) {
    const attempt = (
      request: MessageCreateParamsStreaming,
      mode: Mode,
      thread?: BetaMessageThreadParam,
    ) =>
      Effect.map(options.open(request, thread), (source) => ({
        source,
        mode,
      }));
    const whole = attempt(body, { threaded: false });
    // Nothing continues a fork's answer, so it takes and stores no thread.
    if (fork)
      return { source: (yield* whole).source, finalize: Effect.succeed };
    const create = (replayed: boolean) =>
      attempt(body, { threaded: true, replayed }, { type: 'create' });
    const request = supported
      ? take(body, prefix, yield* Clock.currentTimeMillis)
      : undefined;
    const stored = request?.stored;
    // A new conversation creates a thread; a stored one continues it with
    // only the new messages, or goes out whole if the API cannot hold it.
    const first = () => {
      if (!supported || stored?.mode.threaded === false) return whole;
      if (stored === undefined) return create(false);
      return attempt(
        {
          ...body,
          // Undefined fields are not serialized; an explicit null is refused.
          system: undefined,
          tools: undefined,
          messages: body.messages.slice(stored.length),
        },
        { threaded: true, replayed: false },
        { type: 'continue', previous_message_id: stored.responseId },
      );
    };
    const { source, mode } = yield* first().pipe(
      Effect.catch((error) => {
        const rejection = threadRejection(error);
        if (rejection === 'unsupported') {
          supported = false;
          live.clear();
          return Effect.logWarning(
            `Anthropic refused message threads; sending whole conversations: ${error.message}`,
          ).pipe(Effect.andThen(whole));
        }
        if (rejection === null || stored?.mode.threaded !== true)
          return Effect.fail(error);
        // Lost again right after a replay: the API cannot store this
        // conversation, so it goes out whole from now on.
        if (rejection === 'not-found' && stored.mode.replayed)
          return Effect.logDebug(
            `Anthropic cannot hold this conversation's thread; sending it whole: ${error.message}`,
          ).pipe(Effect.andThen(whole));
        return Effect.logDebug(
          `Anthropic thread not continued; resending the conversation: ${error.message}`,
        ).pipe(Effect.andThen(create(true)));
      }),
    );
    return {
      source,
      finalize: (result: TurnResult) => store(request, result, mode),
    };
  });
}
