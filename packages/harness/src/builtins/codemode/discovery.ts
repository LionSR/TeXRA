/**
 * What a script's `searchTools` and `describeTool` answer, from the tools the
 * step that offered the `script` call pinned. The ranker is Okapi BM25 in
 * memory, not SQLite FTS5: nothing here is stored, and FTS5's `unicode61`
 * tokenizer does not split `inputFiles` or `read_file`.
 */
import { Array as Arr, Number as Num } from 'effect';
import type { ToolDefinition } from '@shared/schemas';
import { type ScriptDoor } from '@agent/runtime/RunCall';
import { firstSentence } from '@utils/text/stringUtils';

import { declarationOf, parameterText } from '@tools/core/declarations';

const STOP_WORDS = new Set(
  'a an and are as at be by for from in is it of on or that the this to with'.split(
    ' ',
  ),
);

/** A plural as its singular: `entries` to `entry`, `files` to `file`. An `e`
 *  after a sibilant goes too, from every term: nothing here can tell which `e`
 *  the plural added, so `search` and `cache` (as `cach`) each meet their
 *  plural. */
const singular = (term: string): string => {
  const base =
    term.length > 4 && term.endsWith('ies')
      ? `${term.slice(0, -3)}y`
      : term.length > 3 && term.endsWith('s') && !term.endsWith('ss')
        ? term.slice(0, -1)
        : term;
  return base.length > 3 && /(?:ss|sh|ch|x|z)e$/.test(base)
    ? base.slice(0, -1)
    : base;
};

/** Lowercase terms, split at camelCase humps and every non-alphanumeric. */
const tokenize = (text: string): string[] =>
  text
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((term) => term !== '' && !STOP_WORDS.has(term))
    .map(singular);

// A definition's text is read once; a step that rewords one offers a new
// object.
const documentsByTool = new WeakMap<
  ToolDefinition,
  {
    readonly definition: ToolDefinition;
    readonly plugin: string;
    readonly counts: ReadonlyMap<string, number>;
    readonly length: number;
  }
>();

/** The tools of `catalog` that match `query`, best first. BM25 with k1 = 1.2, b
 *  = 0.75. */
export function searchTools(
  catalog: ScriptDoor['catalog'],
  query: string,
  limit: number,
): { readonly name: string; readonly line: string }[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  const documents = catalog.map(({ definition, plugin }) => {
    const previous = documentsByTool.get(definition);
    if (previous?.plugin === plugin) return previous;
    const counts = new Map<string, number>();
    const words = tokenize(
      [
        definition.name,
        definition.description,
        plugin,
        parameterText(definition),
      ].join(' '),
    );
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
    const document = { definition, plugin, counts, length: words.length };
    documentsByTool.set(definition, document);
    return document;
  });
  const average =
    Num.sumAll(documents.map(({ length }) => length)) / documents.length || 1;
  const idf = new Map(
    terms.map((term) => {
      const n = Arr.countBy(documents, ({ counts }) => counts.has(term));
      return [
        term,
        Math.log(1 + (documents.length - n + 0.5) / (n + 0.5)),
      ] as const;
    }),
  );
  return documents
    .map(({ definition, counts, length }) => ({
      definition,
      score: terms.reduce((score, term) => {
        const count = counts.get(term) ?? 0;
        const norm = 1.2 * (0.25 + (0.75 * length) / average);
        return score + (idf.get(term) ?? 0) * ((count * 2.2) / (count + norm));
      }, 0),
    }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ definition }) => ({
      name: definition.name,
      line: firstSentence(definition.description),
    }));
}

/** The full declaration of the tool named `name`, if offered. */
export const describeTool = (
  catalog: ScriptDoor['catalog'],
  name: string,
): string | null => {
  const tool = catalog.find(({ definition }) => definition.name === name);
  return tool === undefined ? null : declarationOf(tool.definition, true);
};
