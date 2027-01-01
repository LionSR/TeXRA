/** Searches Lean/Mathlib theorems through https://loogle.lean-lang.org/. */

import {
  truncateWithEllipsis,
  formatResultCount,
} from '@texra-ai/worldline/schemas';
import {
  Array as Arr,
  Cause,
  Duration,
  Effect,
  Number as Num,
  Schema,
} from 'effect';
import { HttpClientResponse } from 'effect/http';

import {
  errorResult,
  executed,
  nullishWithDefault,
  retryTransientFetch,
  scopedOkClient,
  defineTool,
  ToolError,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import { TEXRA_CLIENT } from '@texra/shared/constants/texraClient';

const LOOGLE_TIMEOUT = Duration.seconds(10);
const LOOGLE_CHANNEL = 'lean_loogle';

const LeanLoogleInputSchema = Schema.Struct({
  query: Schema.Union([
    Schema.String,
    Schema.Array(Schema.String)
      .check(Schema.isMinLength(1))
      .check(Schema.isMaxLength(10)),
  ]).annotate({
    description:
      'Search query (type signature or name pattern). Pass an array of strings to batch multiple searches in one call.',
  }),
  limit: nullishWithDefault(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
    10,
    'Max results per query (default: 10)',
  ),
});

const LoogleHitSchema = Schema.Struct({
  name: Schema.String,
  type: Schema.String,
  // Loogle, like the sibling `doc` field below, may omit `module` or send
  // null for it; either reads as an empty module name.
  module: nullishWithDefault(
    Schema.String,
    '',
    'The declaring module, or empty when Loogle sends none.',
  ),
  // Loogle may omit, null, or empty `doc`; formatHit already guards on truthiness.
  doc: Schema.optional(Schema.NullOr(Schema.String)),
});

// The error case first, so an `{ error }` body is never read as an empty
// success.
const LoogleResponseSchema = Schema.Union([
  Schema.Struct({
    error: Schema.String,
    suggestions: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
  }),
  Schema.Struct({ hits: Schema.Array(LoogleHitSchema) }),
]);

function formatHit(hit: typeof LoogleHitSchema.Type, index: number): string {
  return [
    `${index + 1}. **${hit.name}**`,
    `   Type: \`${hit.type}\``,
    `   Module: ${hit.module}`,
    ...(hit.doc ? [`   Doc: ${truncateWithEllipsis(hit.doc, 200)}`] : []),
  ].join('\n');
}

const fetchLoogle = Effect.fn('LoogleTool.fetchLoogle')((query: string) =>
  retryTransientFetch(
    Effect.gen(function* () {
      const client = yield* scopedOkClient;
      const response = yield* client.get('https://loogle.lean-lang.org/json', {
        urlParams: { q: query },
        // Every host asks as TeXRA, not only the editor extension.
        headers: { 'User-Agent': TEXRA_CLIENT.name },
        acceptJson: true,
      });
      // A malformed shape is not transient, so it is not retried.
      return yield* HttpClientResponse.schemaBodyJson(LoogleResponseSchema)(
        response,
      ).pipe(
        Effect.catchTag('SchemaError', (error) =>
          Effect.fail(
            new ToolError(
              `Unexpected Loogle response shape: ${error.message}`,
              { cause: error },
            ),
          ),
        ),
      );
    }),
    {
      minTimeout: 1000,
      timeout: LOOGLE_TIMEOUT,
      onFailedAttempt: (error, retriesLeft) =>
        Effect.logDebug(
          `Loogle query "${query}" failed (${retriesLeft} retries left): ${error.message}`,
        ).pipe(withLogChannel(LOOGLE_CHANNEL)),
    },
  ),
);

/**
 * One query's section of a batch: how many matches it found, the text shown
 * under its heading, and whether it failed rather than found nothing. Every
 * failure is an outcome, so a batch reports each query.
 */
const searchOne = Effect.fn('LoogleTool.searchOne')((
  query: string,
  limit: number,
) => {
  const outcome = (text: string, failed: boolean, hitCount = 0) => ({
    query,
    hitCount,
    text,
    failed,
  });

  return fetchLoogle(query).pipe(
    Effect.map((data) => {
      if ('error' in data) {
        const suggestions = data.suggestions ?? [];
        const suggestionText =
          suggestions.length > 0
            ? `\n\nSuggestions:\n${suggestions.map((s) => `  - ${s}`).join('\n')}`
            : '';
        return outcome(`Error: ${data.error}${suggestionText}`, true);
      }

      const hits = data.hits.slice(0, limit);
      if (hits.length === 0) {
        return outcome(
          `No theorems found matching: ${query}\n\nTry a different type signature or name pattern.`,
          false,
        );
      }
      return outcome(hits.map(formatHit).join('\n\n'), false, hits.length);
    }),
    Effect.catch((error) =>
      Effect.succeed(
        outcome(
          Cause.isTimeoutError(error)
            ? `Loogle API request timed out after ${Duration.format(LOOGLE_TIMEOUT)}. ` +
                `The Loogle server may be overloaded. Retry the request. ` +
                `If it persists, try a simpler type signature or search by name instead.`
            : `Error: ${error.message}`,
          true,
        ),
      ),
    ),
  );
});

const searchLoogle = Effect.fn('LoogleTool.execute')(function* ({
  query,
  limit,
}: typeof LeanLoogleInputSchema.Type) {
  const queries = Arr.ensure(query);
  const results = yield* Effect.forEach(queries, (q) => searchOne(q, limit), {
    concurrency: 'unbounded',
  });

  const totalHits = Num.sumAll(results.map((r) => r.hitCount));
  const allFailed = results.every(({ failed }) => failed);
  const counted = formatResultCount(queries.length, 'query');
  let summary: string;
  if (totalHits > 0) {
    summary = `${formatResultCount(totalHits, 'result')} across ${counted}`;
  } else if (allFailed) {
    summary = `${counted} failed`;
  } else {
    summary = `No results across ${counted}`;
  }

  const output = results
    .map(({ query: q, text }) => `## Query: \`${q}\`\n\n${text}`)
    .join('\n\n---\n\n');
  return allFailed
    ? errorResult(output, { summary })
    : executed(output, summary);
});

export const LeanLoogleTool = defineTool({
  name: 'lean_loogle',
  lane: 'parallel',
  description: `Search for Lean 4 / Mathlib theorems and definitions by type signature or name.

Example queries:
- "Real.sin" - find lemmas mentioning a constant
- "List.map", or "differ" with its quotes kept in the query - search by name or name substring
- "_ * (_ ^ _)" - find lemmas with subexpression pattern
- "(?a -> ?b) -> List ?a -> List ?b" - find List.map by type signature
- "|- tsum _ = _ * tsum _" - search by main conclusion
- "|- _ < _ → tsum _ < tsum _" - search by hypothesis pattern

Supports batched queries: pass an array of strings to search multiple identifiers in one call.

Returns: name, type signature, module (for imports), and documentation.`,
  schema: LeanLoogleInputSchema,
  execute: searchLoogle,
});
