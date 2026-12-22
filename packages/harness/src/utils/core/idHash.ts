// Node imports
import { hash, type BinaryLike } from 'node:crypto';

// Third-party imports
import type { Schema } from 'effect';
import stableStringify from 'safe-stable-stringify';

/** Hex sha256 of a value's stable JSON form. */
export const sha256 = (value: Schema.Json | object): string =>
  hash('sha256', stableStringify(value), 'hex');

/** Hex sha256 of raw text or bytes. */
export const sha256Hex = (source: BinaryLike): string =>
  hash('sha256', source, 'hex');

/** Stable hex prefix of a sha256 digest. */
export function truncatedHexId(source: BinaryLike, length: number): string {
  return sha256Hex(source).slice(0, length);
}
