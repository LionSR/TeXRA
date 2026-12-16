// Local imports
import type { DraftBlob } from '@shared/session/historyTurns';
import { sha256Hex } from '@utils/core/idHash';

/** A draft owns the exact JSON text it hashed until the row is written. */
export class TextBlob implements DraftBlob {
  readonly text: string;
  readonly digest: string;
  readonly #json: string;

  constructor(text: string) {
    this.#json = JSON.stringify(text);
    // Base64 needs only the two quotes. In V8 a slice of a large string
    // shares its storage, so a queued draft keeps one copy of the bytes.
    this.text =
      this.#json.length === text.length + 2 ? this.#json.slice(1, -1) : text;
    this.digest = sha256Hex(this.#json);
    Object.freeze(this);
  }

  /** Plugin drafts can bring their own address. Only this class can supply
   *  already checked bytes, even if a caller copies all its visible fields. */
  static encode(blob: DraftBlob) {
    const { digest, text } = blob;
    if (text === undefined) return { digest };
    const source = #json in blob ? blob : new TextBlob(text);
    if (source.digest !== digest)
      throw new Error(`The blob ${digest} does not hash to its address`);
    return { digest, json: source.#json };
  }
}

/** One row can link an earlier attachment and supply its bytes, in either
 *  order. Keep the bytes when both are present. */
export function rowBlobs() {
  const drafts = new Map<string, DraftBlob>();
  const addresses = new Map<string, string>();
  return {
    link(digest: string) {
      if (!drafts.has(digest)) drafts.set(digest, { digest });
    },
    store(text: string): string {
      const known = addresses.get(text);
      if (known !== undefined) return known;
      const blob = new TextBlob(text);
      addresses.set(text, blob.digest);
      drafts.set(blob.digest, blob);
      return blob.digest;
    },
    values: () => [...drafts.values()],
  };
}
