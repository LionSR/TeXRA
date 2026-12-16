/**
 * A completed answer or an accepted job identifies its request in the
 * run's rows. The content a request carries besides
 * its history (each tool declaration, the system text, the resolved agent
 * definition) is stored once per run as a `context.blob` row under the
 * sha256 of its canonical JSON, written before the first request that sends
 * it. A step's `tools.offered` row names its declarations and system text
 * by address. The `accepted` row, or the `response` for a direct answer,
 * selects the context blob and says whether the send dropped a continuation.
 *
 * What is recorded is the turn the bound model prepared, the provider's own
 * input, so no adapter normalization falls between the record and the wire.
 * `recordedTurn` is the one reading of that record: a resumed background
 * observation rebuilds the turn it resolved from it, never from what
 * current code would render, and in development and CI the invoker checks,
 * before a request leaves the process, that the selected address and the
 * rows read back from the store rebuild that turn exactly.
 */
import { Effect, Result, Schema } from 'effect';
import stableStringify from 'safe-stable-stringify';
import {
  JsonObjectSchema,
  ResolvedTurnSchema,
  sameModelOrigin,
  type ModelOrigin,
  type ResolvedTurn,
  type TurnRequest,
} from '@texra-ai/llm';

import { promptLines } from '@agent/prompt/PromptBuilder';
import {
  PromptSectionsSchema,
  Sha256Schema,
  type PromptSections,
  type RunId,
  type SentRequest,
} from '@shared/schemas';
import type { DatabaseReadFailed, StoredBlobs } from '@shared/session/database';
import type { AcceptedOperation } from '@shared/session/inFlight';
import { RunHistory } from '@shared/session/runHistory';
import type { RunHistoryDraft, RunState } from '@shared/session/runState';
import { sha256, sha256Hex } from '@utils/core/idHash';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { envFlag } from '@utils/system/envFlags';
import { addressedMessages, providerMessages } from '../providerMessages';
import type { AgentRunShape } from './AgentRun';

/**
 * The recorded context of one request: the turn the bound model prepared,
 * which is what the provider receives (the adapter owns normalization, such
 * as a Responses route trimming its instructions or filling required blank
 * ones), less its history and continuation, which the preceding rows
 * hold. Its shape, the controls of each protocol's prepared turn
 * included, is the `context.blob` kind's: a change to it is that kind's
 * new version.
 */
const RecordedRequestSchema = Schema.Struct({
  mode: Schema.Literals(['foreground', 'background']),
  system: Schema.NullOr(Sha256Schema),
  tools: Schema.Array(Sha256Schema),
  /** Tool choice, output limit, storage and the other resolved controls. */
  controls: Schema.Json,
  /** The run's label, system text and declared tools, as it launched. */
  agent: Sha256Schema,
});

/** The continuation a request bound to `origin` chains on, as a spreadable
 *  field; empty when the origin differs or the run holds none (a failed
 *  attempt whose chained response the vendor dropped retires it). */
export const chainedContinuation = (state: RunState, origin: ModelOrigin) =>
  state.continuation !== null &&
  sameModelOrigin(state.continuation.origin, origin)
    ? { continuation: state.continuation }
    : {};

const DeclarationSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  description: Schema.String,
  parameters: JsonObjectSchema,
});

/** One batch of context references. A step already knows the addresses
 *  of the declarations it offers. New content is serialized once to
 *  produce both its address and its row. */
export function contextBlobs(runId: RunId, state: RunState) {
  const rows: RunHistoryDraft[] = [];
  const included = new Set<string>();
  const include = (digest: string, value: () => Schema.Json) => {
    if (!Object.hasOwn(state.contents, digest) && !included.has(digest)) {
      included.add(digest);
      rows.push({
        type: 'context.blob',
        aggregateId: runId,
        payload: { digest, value: value() },
      });
    }
    return digest;
  };
  const record = (value: unknown) => {
    const text = stableStringify(value) ?? '';
    return include(sha256Hex(text), () => JSON.parse(text));
  };
  return { rows, include, record };
}

/**
 * A launch's label, system text and declared tools stay fixed. Each step
 * records its system text and declarations by address. Each attempt
 * selects its own controls and decides whether to use the continuation.
 */
export function requestContext(run: Pick<AgentRunShape, 'runId' | 'config'>) {
  const { label, system, tools } = run.config;
  const agent = { label, system, tools: [...tools] };
  const agentDigest = sha256(agent);
  return (
    state: RunState,
    resolved: ResolvedTurn,
    chained: boolean,
  ): {
    readonly sent: SentRequest;
    readonly rows: readonly RunHistoryDraft[];
  } => {
    const { rows, include, record } = contextBlobs(run.runId, state);
    const offered = state.offeredTools?.filter((tool) => tool.sent) ?? [];
    const request = record({
      mode: resolved.mode,
      system: state.offeredSystem,
      tools: offered.map(({ shown }, index) =>
        include(shown, () => resolved.tools[index]),
      ),
      controls: resolved.controls,
      agent: include(agentDigest, () => agent),
    });
    return {
      sent: { request, ...(!chained && { unchained: true as const }) },
      rows,
    };
  };
}

/**
 * The run's context at a step that renders `context` over the `base` text:
 * the system text its requests send, its sections and delegation targets
 * frozen by the run's first step and the first after a compaction so the
 * cached prefix (tools, system, history) holds, and the system message that
 * tells the model what changed since ('' for nothing).
 */
export function systemTextAt(
  state: RunState,
  base: string | undefined,
  context: PromptSections,
) {
  const contextDigest = sha256(context);
  if (state.offeredContext === null)
    return {
      contextDigest,
      system: base && [base, ...promptLines(context)].join('\n'),
      update: '',
    };
  // Verify the stored record even if its address is still current.
  const told = stored(state, state.offeredContext, PromptSectionsSchema);
  return {
    contextDigest,
    system:
      state.offeredSystem === null
        ? undefined
        : stored(state, state.offeredSystem, Schema.String),
    update:
      state.offeredContext === contextDigest
        ? ''
        : promptLines(context, told).join('\n'),
  };
}

/** A stored value, such as the base system text or the skill catalog a
 *  snapshot names. */
export const stored = <T>(
  state: RunState,
  digest: string,
  schema: Schema.Codec<T>,
): T => Schema.decodeUnknownSync(schema)(blob(state, digest));

/** One stored blob, verified against its address: a blob that is missing
 *  or does not hash to its digest is a corrupt record. */
function blob(state: RunState, digest: string): unknown {
  const value = state.contents[digest];
  if (value === undefined)
    throw new Error(`The run's rows hold no context blob ${digest}`);
  if (sha256(value) !== digest)
    throw new Error(`The context blob ${digest} does not hash to its address`);
  return value;
}

/**
 * The request at `state`, before its acceptance or direct answer. The
 * preceding rows supply its history and any continuation on this origin.
 * Throws on a record that cannot rebuild it.
 */
function recordedTurn(
  state: RunState,
  { request, unchained }: SentRequest,
  origin: ModelOrigin,
) {
  const recorded = Schema.decodeUnknownSync(RecordedRequestSchema)(
    blob(state, request),
  );
  blob(state, recorded.agent);
  return {
    recorded,
    turn: {
      mode: recorded.mode,
      ...(recorded.system === null
        ? {}
        : { system: stored(state, recorded.system, Schema.String) }),
      messages: state.messages,
      tools: recorded.tools.map((digest) =>
        Schema.decodeUnknownSync(DeclarationSchema)(blob(state, digest)),
      ),
      controls: recorded.controls,
      ...(unchained ? {} : chainedContinuation(state, origin)),
    },
  };
}

/** The session log's blob read: how a request's media addresses resolve. */
type ReadBlobs = (
  digests: readonly string[],
) => Effect.Effect<StoredBlobs, DatabaseReadFailed>;

/** What an invocation sends besides the history. */
export interface InvokeRequest {
  readonly system: string | undefined;
  /** The tools this turn advertises; a text-only run advertises none. */
  readonly tools: TurnRequest['tools'];
  readonly toolChoice: TurnRequest['toolChoice'];
}

/**
 * The background turn the provider accepted, rebuilt from its rows on
 * the binding origin it recorded, never prepared again: what current code or
 * settings would render plays no part, so the observed completion anchors
 * the next round exactly as a live submission does. Dies on a record that
 * cannot rebuild one.
 */
export const acceptedTurn = (
  state: RunState,
  accepted: AcceptedOperation,
  blobs: ReadBlobs,
): Effect.Effect<
  Extract<ResolvedTurn, { mode: 'background' }>,
  DatabaseReadFailed
> =>
  Effect.map(providerMessages(state.messages, blobs), (messages) => {
    const { turn } = recordedTurn(state, accepted, accepted.origin);
    const resolved = Schema.decodeUnknownSync(ResolvedTurnSchema)({
      ...accepted.origin,
      ...turn,
      messages,
    });
    if (resolved.mode !== 'background')
      throw new Error('the accepted request was not a background turn');
    return resolved;
  });

/** Why the selected context and the preceding rows do not rebuild the
 *  prepared turn, or null when they do. */
function mismatch(
  state: RunState,
  sent: ResolvedTurn,
  selected: SentRequest,
): string | null {
  const { recorded, turn } = recordedTurn(state, selected, sent);
  // A tool-use request sends the declarations its step recorded as sent:
  // no adapter rewrites them on the way out.
  if (
    state.offeredTools !== null &&
    stableStringify(recorded.tools) !==
      stableStringify(
        state.offeredTools.flatMap(({ shown, sent }) => (sent ? [shown] : [])),
      )
  )
    return "the request does not send the tools its step's tools.offered row records";
  // Indexing `sent` rejects a key some `ResolvedTurn` variant lacks at compile
  // time; `continuation` exists on the Responses and Google variants only.
  const continuationOf = (t: object) =>
    'continuation' in t ? t.continuation : undefined;
  // The rows hold media by address; the sent turn holds the bytes those
  // addresses resolved to, so they are compared as addresses again. Both
  // sides pass through the same conversion, which drops what only the run
  // reads (a message's `kind`).
  const sentTurn = {
    ...sent,
    messages: addressedMessages(sent.messages).messages,
  };
  const rebuilt = {
    ...turn,
    messages: addressedMessages(turn.messages).messages,
  };
  const differ: string[] = (
    ['mode', 'system', 'messages', 'tools', 'controls'] as const
  ).filter(
    (key) => stableStringify(rebuilt[key]) !== stableStringify(sentTurn[key]),
  );
  if (
    stableStringify(continuationOf(turn)) !==
    stableStringify(continuationOf(sent))
  )
    differ.push('continuation');
  return differ.length === 0
    ? null
    : `the rebuilt request differs in ${differ.join(', ')}`;
}

/**
 * With `HARNESS_INTERNAL_VALIDATE_REQUEST_CONTEXT` on, read the run back
 * before dispatch. The selected context must rebuild the prepared turn.
 */
export const checkRecordedRequest = Effect.fn('recordedRequest.check')(
  function* (
    run: Pick<AgentRunShape, 'runId'>,
    sent: ResolvedTurn,
    selected: SentRequest,
  ) {
    if (!(yield* envFlag('HARNESS_INTERNAL_VALIDATE_REQUEST_CONTEXT'))) return;
    const runHistory = yield* RunHistory;
    const state = yield* Effect.orDie(runHistory.load(run.runId));
    const problem = Result.merge(
      Result.try({
        try: () =>
          state === null
            ? 'the run has no rows'
            : mismatch(state, sent, selected),
        catch: toErrorMessage,
      }),
    );
    if (problem !== null)
      return yield* Effect.die(
        new Error(
          `Request context check failed for run ${run.runId}: ${problem}. The durable rows do not record what the model is about to be sent.`,
        ),
      );
  },
);
