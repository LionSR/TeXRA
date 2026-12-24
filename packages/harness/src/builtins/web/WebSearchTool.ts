// Third-party imports
import { Duration, Effect, Result, Schema } from 'effect';

// Internal imports
import {
  retryTransientFetch,
  scopedOkClient,
  toFetchToolError,
} from '@tools/timeouts';
import { defineTool } from '@tools/core/definition';
import { nullishWithDefault } from '@tools/core/inputSchema';
import { executed } from '@tools/core/result';
import { ToolError } from '@shared/schemas';

const DDG_TIMEOUT = Duration.seconds(15);

const WebSearchInputSchema = Schema.Struct({
  query: Schema.String.annotate({
    description: 'Search query to send to the web search provider.',
  }),
  max_results: nullishWithDefault(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
    3,
    'Maximum number of search results to return.',
  ),
});

type WebSearchInput = typeof WebSearchInputSchema.Type;

// ============================================================================
// Response schemas (DuckDuckGo is an external network boundary — validate it)
// ============================================================================

/**
 * `RelatedTopics` entries are self-referential (a topic group nests further
 * `Topics`), so the interface is kept and the recursive schema is typed
 * against it (`Schema.suspend`).
 */
interface DuckDuckGoResult {
  readonly Text?: string | null;
  readonly FirstURL?: string | null;
  readonly Topics?: readonly DuckDuckGoResult[] | null;
}

const DuckDuckGoResultSchema: Schema.Codec<DuckDuckGoResult> = Schema.suspend(
  () =>
    Schema.Struct({
      Text: Schema.optional(Schema.NullOr(Schema.String)),
      FirstURL: Schema.optional(Schema.NullOr(Schema.String)),
      Topics: Schema.optional(
        Schema.NullOr(Schema.Array(DuckDuckGoResultSchema)),
      ),
    }),
);

const DuckDuckGoInfoboxContentItemSchema = Schema.Struct({
  label: Schema.optional(Schema.NullOr(Schema.String)),
  /** Text for a fact; an object or a list for a link to another record. */
  value: Schema.optional(Schema.Unknown),
});

const DuckDuckGoResponseSchema = Schema.Struct({
  /** A direct answer in words; an object for one its page would compute. */
  Answer: Schema.optional(Schema.Unknown),
  Abstract: Schema.optional(Schema.NullOr(Schema.String)),
  AbstractText: Schema.optional(Schema.NullOr(Schema.String)),
  AbstractURL: Schema.optional(Schema.NullOr(Schema.String)),
  AbstractSource: Schema.optional(Schema.NullOr(Schema.String)),
  RelatedTopics: Schema.optional(
    Schema.NullOr(Schema.Array(DuckDuckGoResultSchema)),
  ),
  /** The empty string where there is none. */
  Infobox: Schema.optional(
    Schema.NullOr(
      Schema.Union([
        Schema.Literal(''),
        Schema.Struct({
          content: Schema.optional(
            Schema.NullOr(Schema.Array(DuckDuckGoInfoboxContentItemSchema)),
          ),
        }),
      ]),
    ),
  ),
});

type DuckDuckGoResponse = typeof DuckDuckGoResponseSchema.Type;

/** Query the DuckDuckGo Instant Answers API with transient retries. */
const searchDuckDuckGo = Effect.fn('WebSearchTool.searchDuckDuckGo')(
  (query: string) =>
    retryTransientFetch(
      Effect.gen(function* () {
        const client = yield* scopedOkClient;
        const response = yield* client.get('https://api.duckduckgo.com/', {
          urlParams: {
            q: query,
            format: 'json',
            no_redirect: 1,
            no_html: 1,
          },
          acceptJson: true,
        });
        const raw = yield* response.json;
        // Validate the body at the boundary. A malformed shape is not
        // transient, so it is not retried; the classification below surfaces
        // it as a tool error.
        const parsed = Schema.decodeUnknownResult(DuckDuckGoResponseSchema)(
          raw,
        );
        if (!Result.isSuccess(parsed)) {
          return yield* new ToolError(
            `Unexpected DuckDuckGo response shape: ${parsed.failure.message}`,
          );
        }
        return parsed.success;
      }),
      {
        minTimeout: 500,
        timeout: DDG_TIMEOUT,
      },
    ).pipe(
      Effect.mapError((error) =>
        toFetchToolError(error, {
          timeout: `Web search timed out after ${Duration.format(DDG_TIMEOUT)}. Retry the request.`,
          http: (status) =>
            `Web search failed: HTTP ${status} from DuckDuckGo.`,
          network: (message) => `Web search failed: network error: ${message}`,
          fallback: (message) => `Web search failed: ${message}`,
        }),
      ),
    ),
);

const searchWeb = Effect.fn('WebSearchTool.execute')(function* ({
  query,
  max_results,
}: WebSearchInput) {
  const data: DuckDuckGoResponse = yield* searchDuckDuckGo(query);

  const results: string[] = [];

  if (typeof data.Answer === 'string' && data.Answer) results.push(data.Answer);
  if (data.AbstractText && data.AbstractURL) {
    const source = data.AbstractSource ? ` [${data.AbstractSource}]` : '';
    results.push(`${data.AbstractText}${source} (${data.AbstractURL})`);
  } else if (data.Abstract && data.AbstractURL) {
    results.push(`${data.Abstract} (${data.AbstractURL})`);
  }

  function extractTopics(
    topics: readonly DuckDuckGoResult[],
    limit: number,
  ): void {
    for (const item of topics) {
      if (results.length >= limit) break;
      if (item.Text && item.FirstURL) {
        results.push(`${item.Text} (${item.FirstURL})`);
      }
      if (item.Topics) {
        extractTopics(item.Topics, limit);
      }
    }
  }

  if (data.RelatedTopics) {
    extractTopics(data.RelatedTopics, max_results);
  }

  if (data.Infobox && data.Infobox.content && results.length < max_results) {
    const facts = data.Infobox.content
      .filter((c) => c.label && typeof c.value === 'string' && c.value)
      .slice(0, max_results - results.length)
      .map((c) => `${c.label}: ${c.value}`);
    if (facts.length > 0) {
      results.push(`Key facts: ${facts.join('; ')}`);
    }
  }

  if (results.length === 0) {
    return executed(
      'No results found. This search uses the DuckDuckGo Instant Answers API, which answers entity and factual queries only. Try the plain name of the entity or term, or fetch a known page.',
      `Searched: "${query}" (no results)`,
    );
  }
  return executed(
    results.slice(0, max_results).join('\n\n'),
    `Searched: "${query}"`,
  );
});

export const WebSearchTool = defineTool({
  name: 'web_search',
  lane: 'parallel',
  description:
    'Look up an entity, term or short factual question through the DuckDuckGo Instant Answers API. Returns an abstract with its source link, related topics and key facts. It is not a full web search.',
  schema: WebSearchInputSchema,
  // The owning agent run's cancellation enters here as interruption —
  // without it, a cancelled run would wait out searches (and their
  // retries) that only observe the internal timeout.
  execute: searchWeb,
});
