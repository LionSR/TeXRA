/** Random secrets for the device flow. */

import { encodeBase64Url } from '@std/encoding/base64url';

/** Cryptographically random URL-safe base64 string from `byteCount` bytes. */
export function randomBase64Url(byteCount: number): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(byteCount)));
}
