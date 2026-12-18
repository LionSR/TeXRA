import { Schema } from 'effect';
import { decodingDefault } from '@texra-ai/worldline/schemas';

/**
 * Output formats every `texra` command can emit: human text, one JSON result,
 * or a stream of NDJSON records. The `outputFormat` catalog row, the
 * `--output-format` flag, and the `TEXRA_OUTPUT_FORMAT` environment read all
 * parse the same list.
 */
export const CLI_OUTPUT_FORMATS = Object.freeze([
  'text',
  'json',
  'ndjson',
] as const);

/** The format a command emits when nothing names one. */
export const CLI_OUTPUT_FORMAT_DEFAULT =
  'text' satisfies (typeof CLI_OUTPUT_FORMATS)[number];

export const CliOutputFormatSchema = decodingDefault(
  Schema.Literals(CLI_OUTPUT_FORMATS),
  CLI_OUTPUT_FORMAT_DEFAULT,
);

export type CliOutputFormat = typeof CliOutputFormatSchema.Type;
