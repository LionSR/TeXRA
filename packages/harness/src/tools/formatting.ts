// Third-party imports
import { Effect, type FileSystem, Schema, SchemaGetter } from 'effect';

// Local imports
import { OneBasedLineSchema } from '@shared/schemas';
import { formatResultCount, splitContentLines } from '@utils/text/stringUtils';
import { optionalInput } from './core/inputSchema';
import { executed } from './core/result';

const LineRangeObjectSchema = Schema.Struct({
  start: OneBasedLineSchema.annotate({
    description: 'First line, 1-indexed.',
  }),
  end: optionalInput(
    OneBasedLineSchema,
    'Last line, inclusive and 1-indexed; the end of the file when omitted.',
  ),
}).check(
  Schema.makeFilter(
    (value) =>
      value.end == null ||
      value.end >= value.start || {
        path: ['end'],
        issue: 'the range end must be greater than or equal to its start',
      },
  ),
);

/**
 * The line range a file-viewing tool takes (`read_file`'s `range`, the
 * executions tool's `view_range`): `{start, end}`, or the `[start, end]`
 * array models also send, decoded to the same object.
 */
export const LineRangeSchema = Schema.Union([
  LineRangeObjectSchema,
  Schema.Tuple([
    OneBasedLineSchema,
    Schema.optionalKey(Schema.NullOr(OneBasedLineSchema)),
  ]).pipe(
    Schema.decodeTo(LineRangeObjectSchema, {
      decode: SchemaGetter.transform(([start, end]) => ({ start, end })),
      encode: SchemaGetter.transform(({ start, end }) => [start, end]),
    }),
  ),
]);

/** A decoded {@link LineRangeSchema}: 1-based, `end` inclusive. */
export type LineRange = typeof LineRangeSchema.Type;

/** Maximum lines returned in a single file view before truncation. */
const READ_FILE_MAX_LINES = 2000;

interface FileViewOptions {
  path: string;
  /** A text file, or the already decoded body of a multipart email. */
  content: { fs: FileSystem.FileSystem; file: string } | string;
  range?: LineRange | null;
  maxLines?: number;
}

/** Count through the requested end, keeping only the part that will be
 *  shown. An open range needs the exact number of omitted lines. */
export const formatFileView = Effect.fn('formatFileView')(function* ({
  path,
  content,
  range,
  maxLines = READ_FILE_MAX_LINES,
}: FileViewOptions) {
  const start = range?.start ?? 1;
  const end = range?.end ?? Infinity;
  const last = Math.min(end, start + maxLines - 1);
  let lines: string[];
  let total: number;
  if (typeof content === 'string') {
    const all = splitContentLines(content);
    lines = all.slice(start - 1, last);
    total = Math.min(end, all.length);
  } else {
    // When the end is omitted we need the entire file to give an exact
    // line count. Otherwise stop reading as soon as the range is complete.
    const { fs, file } = content;
    const input = range?.end == null ? undefined : yield* fs.open(file);
    const block = 64 * 1024;
    let buffer = input ? Buffer.allocUnsafe(block) : yield* fs.readFile(file);
    const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
    let text = '';
    let breaks = 0;
    let partial = false;
    while (breaks < end) {
      const n = input ? yield* input.read(buffer) : buffer.length;
      if (n === 0) break;
      const bytes = buffer.subarray(0, n);
      // LF cannot occur inside a multi-byte UTF-8 character. Skip the
      // bytes outside the view without decoding them.
      let from = breaks < start - 1 ? n : 0;
      let to = breaks < last ? n : 0;
      for (let i = bytes.indexOf(10); i !== -1; i = bytes.indexOf(10, i + 1)) {
        breaks++;
        if (breaks === start - 1) from = i + 1;
        if (breaks === last) to = i + 1;
        if (breaks === end) break;
      }
      if (to > from)
        text += decoder.decode(bytes.subarray(from, to), { stream: true });
      partial = bytes[n - 1] !== 10;
      if (!input) break;
      // Use a small first read for short ranges, then reuse one buffer
      // for the rest of the scan.
      if (breaks < end && buffer.length === block && n === block)
        buffer = Buffer.allocUnsafe(2 * 1024 * 1024);
    }
    total = Math.min(end, breaks + Number(partial));
    lines = splitContentLines(
      (text + decoder.decode()).replaceAll('\r\n', '\n'),
    );
  }
  const output = lines.map(
    (line, i) => `${String(start + i).padStart(6)}\t${line}`,
  );
  const omitted = total - last;
  if (omitted > 0)
    output.push(`...(truncated, ${formatResultCount(omitted, 'more line')})`);

  let summary = `Read ${path}`;
  if (!lines.length) {
    summary +=
      total === 0 ? ' (file is empty)' : ' (no lines in requested range)';
  } else if (range || omitted > 0) {
    const label =
      lines.length === 1
        ? `line ${start}`
        : `lines ${start}-${start + lines.length - 1}`;
    summary = `Read ${label} of ${path}`;
  }
  if (range?.end != null && range.end > total)
    summary += ` (requested end ${range.end} exceeds file length ${total})`;

  return executed(output.join('\n'), summary);
}, Effect.scoped);
