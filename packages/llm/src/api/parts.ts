/**
 * The part vocabulary every provider codec reports a response in, and the
 * canonical-part algebra the turn assembly applies: identity, restatement and
 * growth by appended text.
 */
// Node imports
import { isDeepStrictEqual } from 'node:util';

// Third-party imports
import { Predicate } from 'effect';

// Local imports - canonical model contract
import { responseItemId } from '../message.js';
import type { ResolvedTurn, TurnResult } from '../turn.js';

/** One canonical content part of a completed turn. */
export type Part = TurnResult['content'][number];
/** One part of a user turn or a tool result. */
export type InputPart = Extract<
  ResolvedTurn['messages'][number],
  { role: 'user' }
>['content'][number];

/**
 * What every codec reports a response as. A part opens at its position in
 * canonical shape, grows by appends and evidence, and closes. A `close` with
 * content replaces what streamed by the provider's own item; a `null` one
 * drops the part. An `open` on an open call restates its identity: each
 * field it names fills an unknown (empty) one or must agree.
 */
export type PartEvent =
  | {
      readonly kind: 'identity';
      readonly id: string | null;
      readonly model: string | null;
    }
  | { readonly kind: 'open'; readonly index: number; readonly part: Part }
  | {
      readonly kind: 'append';
      readonly index: number;
      /** `arguments` is a call's argument bytes; the rest are displayed. */
      readonly channel:
        | 'text'
        | 'refusal'
        | 'summary'
        | 'reasoning'
        | 'arguments';
      readonly text: string;
      /** A named item supplies its own content at close. Its deltas are for display. */
      readonly item?: string;
    }
  | {
      readonly kind: 'evidence';
      readonly index: number;
      readonly evidence: NonNullable<
        Extract<Part, { kind: 'reasoning' }>['evidence']
      >;
    }
  | {
      readonly kind: 'close';
      readonly index: number;
      readonly content?: Part | null;
    }
  | { readonly kind: 'usage'; readonly usage: TurnResult['usage'] }
  | {
      readonly kind: 'finish';
      /** A `null` reason leaves it to the final content: a tool-call
       *  finish when it holds calls, else a plain stop. */
      readonly finishReason: TurnResult['finishReason'] | null;
      /** The terminal item list. It supplies content only for a turn with
       *  no item events, or the items a resumed observation joined too late
       *  to see close (see `finishedContent`). */
      readonly snapshot?: readonly Part[];
    };

/** Whether a batch ends its response: only a terminal event's parts
 *  finish, and the stream is read no further than them. */
export const finishes = (parts: readonly PartEvent[]): boolean =>
  parts.some((part) => part.kind === 'finish');

/** One position's part as it grows; a `null` part was dropped. */
export type Slot = {
  part: Part | null;
  closed: boolean;
  /** A call's seed arguments stand until its first streamed bytes. */
  streamedArguments: boolean;
};

/** How a provider names a part: its item id, else its call id. */
export const keyOf = (part: Part): string | undefined =>
  responseItemId(part) ??
  (part.kind === 'local-call' ? part.providerCallId : undefined);

/** The same provider item: its kind, item id and call identity agree. */
export const sameIdentity = (left: Part, right: Part): boolean =>
  left.kind === right.kind &&
  responseItemId(left) === responseItemId(right) &&
  (left.kind !== 'local-call' ||
    (right.kind === 'local-call' &&
      left.providerCallId === right.providerCallId &&
      left.name === right.name));

/**
 * A restatement may omit what it repeats but never change it. Reasoning's
 * encrypted blob is excluded: OpenAI re-encrypts the same reasoning each
 * time it restates an item, and the first is kept.
 */
export const restates = (done: unknown, again: unknown): boolean =>
  !Predicate.isObject(again)
    ? isDeepStrictEqual(done, again)
    : Predicate.isObjectOrArray(done) &&
      Object.entries(again).every(
        ([key, value]) =>
          value === undefined ||
          key === 'encryptedContent' ||
          restates(Reflect.get(done, key), value),
      );

/** Coalesce text onto the last element of the same kind. */
const coalesce = <K extends string>(
  list: readonly { readonly kind: K; readonly text: string }[],
  kind: K,
  text: string,
) => {
  const last = list.at(-1);
  return last?.kind === kind
    ? list.with(-1, { kind, text: last.text + text })
    : [...list, { kind, text }];
};

/**
 * Check an append against its open item. Responses supplies the entire item
 * at close. Only the other protocols need the text assembled here.
 */
export function appendToSlot(
  slot: Slot,
  { channel, item, text }: Extract<PartEvent, { kind: 'append' }>,
): boolean {
  const part = slot.part;
  if (!part || slot.closed || (item !== undefined && keyOf(part) !== item))
    return false;
  switch (channel) {
    case 'text':
    case 'refusal':
      if (part.kind !== 'message') return false;
      if (item === undefined)
        slot.part = { ...part, content: coalesce(part.content, channel, text) };
      break;
    case 'summary':
    case 'reasoning':
      if (part.kind !== 'reasoning') return false;
      if (item === undefined) {
        const field = channel === 'summary' ? 'summary' : 'content';
        slot.part = {
          ...part,
          [field]: coalesce(part[field] ?? [], 'text', text),
        };
      }
      break;
    case 'arguments':
      if (part.kind !== 'local-call') return false;
      slot.part = {
        ...part,
        argumentsText:
          (slot.streamedArguments ? part.argumentsText : '') + text,
      };
      slot.streamedArguments = true;
      break;
  }
  return true;
}
