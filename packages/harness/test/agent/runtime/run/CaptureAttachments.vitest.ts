import { describe, expect, it } from 'vitest';

import { captureAttachments } from '@agent/runtime/run/mediaInput';

/** Minimal PNG header (signature + IHDR) with the given dimensions. */
function pngHeader(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from([0, 0, 0, 13]),
    Buffer.from('IHDR'),
    ihdr,
  ]);
}

describe('captureAttachments oversized-image handling', () => {
  it('stores no bytes of any tool image beyond the dimension limit', () => {
    for (const bytes of [pngHeader(2001, 100), pngHeader(100, 2001)]) {
      const { attachments, blobs } = captureAttachments([
        { path: 'screenshot.png', mimeType: 'image/png', bytes },
      ]);
      expect(attachments.map(({ content }) => content.kind)).toEqual([
        'metadata-only',
      ]);
      expect(blobs).toEqual([]);
    }
  });
});
