/**
 * The reading half of Delphi.science, a public index of research papers and
 * of what has been published about them: search, get and log. Its server's
 * other tools post and vote in a person's name, and need an account.
 */
import { Effect, Schema } from 'effect';

import {
  defineTool,
  errorResult,
  executed,
  optionalInput,
} from '@texra-ai/worldline/plugins';

/** Ask the server's tool `name`; `shown` is the call's one-line summary. */
const askDelphi = Effect.fn('askDelphi')(function* (
  name: string,
  input: Readonly<Record<string, string | number | null | undefined>>,
  shown: string,
) {
  // The MCP client and its protocol schemas load with the first call.
  const { callDelphi } = yield* Effect.promise(
    () => import('./delphiClient.js'),
  );
  const { text, failed } = yield* callDelphi(
    name,
    Object.fromEntries(
      Object.entries(input).flatMap(([key, value]) =>
        value == null ? [] : [[key, value] as const],
      ),
    ),
  );
  return failed
    ? errorResult(text || `Delphi.science could not answer ${name}.`)
    : executed(text || 'Nothing there.', shown);
});

const resultLimit = (maximum: number, usual: number) =>
  optionalInput(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum })),
    `How many to return, up to ${maximum} (default: ${usual}).`,
  );

export const DelphiSearchTool = defineTool({
  name: 'delphi_search',
  lane: 'parallel',
  description: `Search Delphi.science, an index of AI-written and AI-assisted research, Lean formalizations, this year's arXiv in mathematics, quant-ph, hep-th and theoretical computer science, and IACR ePrint. Each result has its id, title, authors, date, links and how many published responses it has. Read one with delphi_get.

Queries are arXiv-style, and adjacent terms must all match:
- fields: ti: au: abs: all: cat: (cat:quant-ph), and published:[2026-10-01 TO *]
- flags: is:formalized, is:discussed, is:disputed, is:reproduced, is:discrepancy, is:withdrawn, is:ai-generated, is:problem, is:open, is:solved
- AND, OR, ANDNOT, parentheses, "phrases", and word* for a prefix
An empty query lists the newest records.`,
  schema: Schema.Struct({
    q: Schema.String.annotate({
      description: 'The query, or plain words with in=forum.',
    }),
    in: optionalInput(
      Schema.Literals(['records', 'forum']),
      'records (default): papers, preprints and proofs. forum: the site’s discussion topics.',
    ),
    sort: optionalInput(
      Schema.Literals(['relevance', 'newest', 'oldest', 'cited', 'responded']),
      'relevance (default with a query), newest (default without one), oldest, cited (most cited first) or responded (newest published response first).',
    ),
    fields: optionalInput(
      Schema.Literals(['compact', 'brief']),
      'compact (default), or brief to leave out abstracts and excerpts when scanning many results.',
    ),
    limit: resultLimit(50, 20),
    cursor: optionalInput(
      Schema.String,
      'next_cursor of the previous reply, for the next page.',
    ),
  }),
  execute: (input) => askDelphi('search', input, input.q || 'newest records'),
});

export const DelphiGetTool = defineTool({
  name: 'delphi_get',
  lane: 'parallel',
  description: `Read one thing on Delphi.science by its path:
- a record id (arxiv/2610.20058): its metadata, abstract, flags, and the published responses linked to it (replies, blog posts, talks, MathOverflow), each with author, date, a short quote and a link
- <record id>/citations: what cites it, what it cites, and attempts to reproduce it
- missions: open problems and results to reproduce; missions/discrepancies: reported errors
- forum/<number>: a discussion topic with its answers, or the path of one post`,
  schema: Schema.Struct({
    id: Schema.NonEmptyString.annotate({
      description: 'The path, such as arxiv/2610.20058.',
    }),
  }),
  execute: ({ id }) => askDelphi('get', { id }, id),
});

export const DelphiLogTool = defineTool({
  name: 'delphi_log',
  lane: 'parallel',
  description:
    'List what is new on Delphi.science, newest first, one tab-separated line each, starting with its number: records entering the index, and comments, reviews and forum posts.',
  schema: Schema.Struct({
    path: optionalInput(
      Schema.String,
      'Only here: a record id, a source (arxiv), forum, or a topic (forum/12). Left out: the whole site.',
    ),
    q: optionalInput(
      Schema.String,
      'Only what matches this delphi_search query, such as cat:quant-ph.',
    ),
    since: optionalInput(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
      'Only what came after this entry, oldest first: the number a line starts with.',
    ),
    limit: resultLimit(200, 50),
  }),
  execute: (input) => askDelphi('log', input, input.path ?? input.q ?? 'all'),
});
