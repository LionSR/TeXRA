// Third-party imports
import { Effect, Schema } from 'effect';
import mime from 'mime-types';
import PostalMime from 'postal-mime';

// Local imports
import { createHtmlToMarkdown } from '@tools/web/htmlToMarkdown';
import { isViewableImageMimeType } from '@utils/files/mimeUtils';

import type { Address, Attachment, Email } from 'postal-mime';

/** An image extracted from the email (inline or attached). */
interface EmlImageAttachment {
  /** Original filename, or a generated one like "image-1.png" */
  filename: string;
  /** MIME type (e.g. "image/png") */
  mimeType: string;
  /** Raw image bytes */
  bytes: Uint8Array;
}

interface EmlParseResult {
  /** Human-readable representation of the email (plain text, or Markdown when falling back from an HTML-only body) */
  text: string;
  /** Image attachments extracted from the email */
  images: EmlImageAttachment[];
}

interface AttachmentPartition {
  images: EmlImageAttachment[];
  otherNames: string[];
}

const turndownService = createHtmlToMarkdown();

/**
 * `postal-mime` rejected the message. It is a parser over a string this
 * process already holds, not a host port, so there is one reason and it
 * carries the library's own error.
 */
class EmlParseFailed extends Schema.TaggedError<EmlParseFailed>()(
  'EmlParseFailed',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

/**
 * Parse an EML file's bytes into a human-readable representation,
 * and extract any image attachments.
 *
 * Extracts key headers (From, To, CC, Subject, Date) and the text body.
 * When no plain-text part exists, falls back to a Markdown conversion of the HTML body.
 * Non-image attachment filenames are listed at the end of the text.
 */
export const parseEml = Effect.fn('parseEml')(function* (
  rawEml: Uint8Array,
): Effect.fn.Return<EmlParseResult, EmlParseFailed> {
  // A leading BOM hides the headers from the MIME parser, which then reads
  // the whole message as its body.
  const hasBom = rawEml[0] === 0xef && rawEml[1] === 0xbb && rawEml[2] === 0xbf;
  const email = yield* Effect.tryPromise({
    try: () => PostalMime.parse(hasBom ? rawEml.subarray(3) : rawEml),
    catch: (cause) =>
      new EmlParseFailed({
        message: 'The .eml message could not be parsed.',
        cause,
      }),
  });
  const partition = partitionAttachments(email.attachments);
  const text = formatEmail(email, partition);
  return { text, images: partition.images };
});

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

function formatEmail(
  email: Email,
  { images, otherNames }: AttachmentPartition,
): string {
  const sections: string[] = [];

  // -- Headers --------------------------------------------------------------
  const headerLines: string[] = [];

  if (email.from) {
    headerLines.push(`From: ${formatAddress(email.from)}`);
  }
  if (email.to?.length) {
    headerLines.push(`To: ${email.to.map(formatAddress).join(', ')}`);
  }
  if (email.cc?.length) {
    headerLines.push(`CC: ${email.cc.map(formatAddress).join(', ')}`);
  }
  if (email.date) {
    headerLines.push(`Date: ${email.date}`);
  }
  if (email.subject) {
    headerLines.push(`Subject: ${email.subject}`);
  }
  if (email.messageId) {
    headerLines.push(`Message-ID: ${email.messageId}`);
  }

  if (headerLines.length > 0) {
    sections.push(headerLines.join('\n'));
  }

  // -- Body -----------------------------------------------------------------
  // Falls back to a Markdown conversion of the HTML body (preserving lists,
  // links, and emphasis) when no text/plain part exists.
  const body = (
    email.text ?? turndownService.turndown(email.html ?? '')
  ).trim();
  if (body) {
    sections.push(body);
  }

  // -- Image attachments (returned as binary, noted in text) ----------------
  if (images.length > 0) {
    sections.push(
      `Images (attached for visual inspection):\n${images.map((img) => `  - ${img.filename}`).join('\n')}`,
    );
  }

  // -- Non-image attachments (listed by name only) --------------------------
  if (otherNames.length > 0) {
    sections.push(
      `Other attachments:\n${otherNames.map((n) => `  - ${n}`).join('\n')}`,
    );
  }

  return sections.join('\n\n');
}

// ---------------------------------------------------------------------------
// Image extraction
// ---------------------------------------------------------------------------

function partitionAttachments(attachments: Attachment[]): AttachmentPartition {
  const images: EmlImageAttachment[] = [];
  const otherNames: string[] = [];
  let unnamedCounter = 0;

  for (const att of attachments) {
    // An SVG part is listed by name, as `read_file` reads one as text.
    if (!isViewableImageMimeType(att.mimeType.toLowerCase())) {
      if (att.filename) otherNames.push(att.filename);
      continue;
    }

    const bytes = toUint8Array(att.content);
    if (bytes.byteLength === 0) continue;

    const filename =
      att.filename ||
      `image-${++unnamedCounter}.${mime.extension(att.mimeType) || att.mimeType.slice('image/'.length)}`;
    images.push({ filename, mimeType: att.mimeType, bytes });
  }

  return { images, otherNames };
}

function toUint8Array(content: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (content instanceof Uint8Array) return content;
  if (content instanceof ArrayBuffer) return new Uint8Array(content);
  // base64-encoded string — Buffer.from decodes in place, wrap as Uint8Array view
  return new Uint8Array(Buffer.from(content, 'base64'));
}

function formatAddress(addr: Address): string {
  if (addr.group) {
    const members = addr.group.map(formatAddress).join(', ');
    return addr.name ? `${addr.name}: ${members}` : members;
  }
  return addr.name ? `${addr.name} <${addr.address}>` : (addr.address ?? '');
}
