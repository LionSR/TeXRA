import { Buffer } from 'node:buffer';

/** Lowercase hex SHA-256 digest, the hash-at-rest form for bearer secrets. */
export async function sha256Hex(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  );
  return Buffer.from(bytes).toString('hex');
}
