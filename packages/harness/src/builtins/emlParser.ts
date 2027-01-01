// Third-party imports
import { Effect, Schema } from 'effect';
import mime from 'mime-types';

// Local imports
import { htmlToMarkdown } from '@builtins/web/htmlToMarkdown';
import { mediumOf } from '@utils/files/mimeUtils';

import type { Address, Attachment } from 'postal-mime';

/** An image extracted from the email (inline or attached). */
interface EmlImageAttachment {
  /** Original filename, or a generated one like "image-1.png" */
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
}

/** The message, or its HTML body, could not be parsed. */
class EmlParseFailed extends Schema.TaggedError<EmlParseFailed>()(
  'EmlParseFailed',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

/**
 * An EML file's bytes as text (its key headers, its plain-text body or else a
 * Markdown conversion of the HTML one, and the names of its attachments), with
 * its image attachments.
 */
export const parseEml = Effect.fn('parseEml')(function* (
  rawEml: Uint8Array,
): Effect.fn.Return<
  { readonly text: string; readonly images: EmlImageAttachment[] },
  EmlParseFailed
> {
  // A leading BOM hides the headers from the MIME parser, which then reads
  // the whole message as its body.
  const hasBom = rawEml[0] === 0xef && rawEml[1] === 0xbb && rawEml[2] === 0xbf;
  const email = yield* Effect.tryPromise({
    try: async () => {
      const { default: PostalMime } = await import('postal-mime');
      return PostalMime.parse(hasBom ? rawEml.subarray(3) : rawEml);
    },
    catch: (cause) =>
      new EmlParseFailed({
        message: 'The .eml message could not be parsed.',
        cause,
      }),
  });
  const { images, otherNames } = partitionAttachments(email.attachments);
  const body =
    email.text ??
    (yield* htmlToMarkdown(email.html ?? '').pipe(
      Effect.mapError(
        (cause) => new EmlParseFailed({ message: cause.message, cause }),
      ),
    ));
  const addresses = (list: Address[] | undefined) =>
    list?.map(formatAddress).join(', ');
  const headers = [
    ['From', email.from && formatAddress(email.from)],
    ['To', addresses(email.to)],
    ['CC', addresses(email.cc)],
    ['Date', email.date],
    ['Subject', email.subject],
    ['Message-ID', email.messageId],
  ].flatMap(([name, value]) => (value ? [`${name}: ${value}`] : []));
  const listed = (title: string, names: readonly string[]) =>
    names.length === 0
      ? ''
      : `${title}:\n${names.map((name) => `  - ${name}`).join('\n')}`;
  const text = [
    headers.join('\n'),
    body.trim(),
    listed(
      'Images (attached for visual inspection)',
      images.map(({ filename }) => filename),
    ),
    listed('Other attachments', otherNames),
  ]
    .filter(Boolean)
    .join('\n\n');
  return { text, images };
});

function partitionAttachments(attachments: Attachment[]) {
  const images: EmlImageAttachment[] = [];
  const otherNames: string[] = [];
  let unnamedCounter = 0;
  for (const att of attachments) {
    // An SVG part is listed by name, as `read_file` reads one as text.
    if (mediumOf(att.mimeType.toLowerCase()) !== 'image') {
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
  return new Uint8Array(Buffer.from(content, 'base64'));
}

function formatAddress(addr: Address): string {
  if (addr.group) {
    const members = addr.group.map(formatAddress).join(', ');
    return addr.name ? `${addr.name}: ${members}` : members;
  }
  return addr.name ? `${addr.name} <${addr.address}>` : addr.address;
}
