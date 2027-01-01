/**
 * What a run's requests are built from besides its history. The system
 * text, the context told and each tool declaration are stored once per run,
 * as a `context.blob` row under the sha256 of its canonical JSON, and a
 * step's `tools.offered` row names what it sends by address, both committed
 * before the request leaves. An accepted background operation is observed
 * under the turn those rows rebuild ({@link acceptedTurn}).
 */
import { Effect, Schema } from 'effect';
import stableStringify from 'safe-stable-stringify';
import {
  ResolvedTurnSchema,
  sameModelOrigin,
  ToolDefinitionSchema,
  type ModelOrigin,
  type ResolvedTurn,
  type TurnRequest,
} from '@texra-ai/llm';

import { promptLines } from '@agent/prompt/PromptBuilder';
import {
  PromptSectionsSchema,
  type PromptSections,
  type RunId,
} from '@shared/schemas';
import type { DatabaseReadFailed, StoredBlobs } from '@shared/session/database';
import type { AcceptedOperation } from '@shared/session/inFlight';
import type { RunHistoryDraft, RunState } from '@shared/session/runState';
import { sha256, sha256Hex } from '@utils/core/idHash';
import { providerMessages } from '../providerMessages';

/** The continuation a request bound to `origin` chains on, as a spreadable
 *  field; empty when the origin differs or the run holds none (a failed
 *  attempt whose chained response the vendor dropped retires it). */
export const chainedContinuation = (state: RunState, origin: ModelOrigin) =>
  state.continuation !== null &&
  sameModelOrigin(state.continuation.origin, origin)
    ? { continuation: state.continuation }
    : {};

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
  const record = (value: Schema.Json | object) => {
    const text = stableStringify(value);
    return include(sha256Hex(text), () => JSON.parse(text));
  };
  return { rows, include, record };
}

/**
 * The run's context at a step that renders `context` over the `base` text:
 * the system text frozen by the first step and the first after compaction,
 * and the message that tells the model what changed since, including the
 * lists in the frozen script declaration ('' for no change).
 */
export function systemTextAt(
  state: RunState,
  base: string | undefined,
  context: PromptSections,
) {
  const contextDigest = sha256(context);
  // Verify the stored record even if its address is still current.
  const told = toldContext(state);
  if (told === undefined)
    return {
      contextDigest,
      system: base && [base, ...promptLines(context)].join('\n'),
      update: '',
    };
  return {
    contextDigest,
    system: offeredSystemText(state),
    update:
      state.offeredContext === contextDigest
        ? ''
        : promptLines(context, told).join('\n'),
  };
}

/** The context the run's model was told, as its latest offer records it;
 *  undefined until a step tells one, and after an edit or a model switch
 *  that the next step renders it for again. */
export const toldContext = (state: RunState): PromptSections | undefined =>
  state.offeredContext === null
    ? undefined
    : stored(state, state.offeredContext, PromptSectionsSchema);

/** The system text the run's latest offer records, the one its requests
 *  send; undefined until a step records one. */
const offeredSystemText = (state: RunState): string | undefined =>
  state.offeredSystem === null
    ? undefined
    : stored(state, state.offeredSystem, Schema.String);

/** The system text and tools the run's latest offer records: what its
 *  requests send until a step changes them. */
export const offeredRequest = (state: RunState) => ({
  system: offeredSystemText(state),
  tools: (state.offeredTools ?? []).flatMap(({ shown, sent }) =>
    sent ? [stored(state, shown, ToolDefinitionSchema)] : [],
  ),
});

/** A stored value, such as the base system text or the skill catalog a
 *  snapshot names. */
export const stored = <T>(
  state: RunState,
  digest: string,
  schema: Schema.Codec<T, unknown>,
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

/** What an invocation sends besides the history. */
export interface InvokeRequest {
  readonly system: string | undefined;
  /** The tools this turn advertises; a text-only run advertises none. */
  readonly tools: TurnRequest['tools'];
  readonly toolChoice: TurnRequest['toolChoice'];
}

/**
 * The background turn the provider accepted, as its rows hold it: the
 * history, the system text and tools its step offered, and the controls its
 * `accepted` row carries. It is never prepared again, so nothing current
 * code or settings would render plays a part, and the observed completion
 * anchors the next round as a live submission does. It names no
 * continuation: the request that chained on one has left, and finishing the
 * turn reads none. Dies on rows that cannot rebuild it.
 */
export const acceptedTurn = (
  state: RunState,
  { operation, controls }: AcceptedOperation,
  /** The session log's blob read: how the media addresses resolve. */
  blobs: (
    digests: readonly string[],
  ) => Effect.Effect<StoredBlobs, DatabaseReadFailed>,
): Effect.Effect<
  Extract<ResolvedTurn, { mode: 'background' }>,
  DatabaseReadFailed
> =>
  Effect.map(providerMessages(state, blobs), (messages) => {
    const { system, tools } = offeredRequest(state);
    const resolved = Schema.decodeUnknownSync(ResolvedTurnSchema)({
      ...operation.origin,
      mode: 'background',
      ...(system !== undefined && { system }),
      messages,
      tools,
      controls,
    });
    if (resolved.mode !== 'background')
      throw new Error('the accepted request was not a background turn');
    return resolved;
  });
