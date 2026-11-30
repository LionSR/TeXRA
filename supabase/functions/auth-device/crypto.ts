/** Random-secret and hashing primitives for the device flow. */

import { encodeBase64Url } from '@std/encoding/base64url';
import { encodeHex } from '@std/encoding/hex';

/** Cryptographically random URL-safe base64 string from `byteCount` bytes. */
export function randomBase64Url(byteCount: number): string {
  return encodeBase64Url(crypto.getRandomValues(new Uint8Array(byteCount)));
}

/** Lowercase hex SHA-256 digest, the hash-at-rest form for bearer secrets. */
export async function sha256Hex(value: string): Promise<string> {
  return encodeHex(
    await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
  );
}
