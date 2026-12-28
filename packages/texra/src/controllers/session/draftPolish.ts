import { Effect } from 'effect';

import { helperCall } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { Rejected } from '@texra-ai/worldline/schemas';
import { draftFailure } from '@texra/controllers/session/hostCallFailure';

import type { WorkspaceRoots } from '@texra-ai/worldline';

const CHANNEL = 'TextEnhancement';

const CDATA_PATTERN = /<!\[CDATA\[([\s\S]*?)\]\]>/g;

/**
 * The content of the last `<tagName>` element in `inputContent`, with every
 * CDATA wrapper removed, nested ones included; undefined with no element.
 */
function extractTextFromTag(
  inputContent: string,
  tagName: string,
): string | undefined {
  const regex = new RegExp(`<${tagName}>(.*?)</${tagName}>`, 'gs');
  let current = [...inputContent.matchAll(regex)].at(-1)?.[1];
  if (current === undefined) return undefined;
  while (true) {
    const cleaned: string = current.replaceAll(CDATA_PATTERN, '$1');
    if (cleaned === current) return cleaned;
    current = cleaned;
  }
}

/**
 * The polish instruction. The raw user text is appended after it verbatim;
 * nothing is templated, so user text can't inject template syntax.
 */
const POLISH_PROMPT_PREFIX =
  [
    'Correct any spelling errors, typos, grammatical mistakes, or punctuation ' +
      'issues. Preserve the original meaning and tone without adding new ' +
      'content or changing the structure unless necessary for clarity.',
    '',
    'Apply these formatting rules:',
    '1. If you spot inline LaTeX formulas, ensure they are wrapped with $ symbols (e.g., $E=mc^2$)',
    '2. If you spot XML tags, fix any unbalanced or unpaired tags',
    '3. If you spot Markdown syntax (like headers, lists, emphasis, links), fix any incorrect syntax',
    '',
    'Return the corrected text wrapped in <corrected_text> XML tags.',
    '',
    'Text to correct:',
  ].join('\n') + '\n';

/**
 * Polish `text` with the configured helper model. Fails with the reason the
 * helper could not answer, formatted for the user.
 *
 * The helper model is resolved and bound against the requesting roots'
 * settings.
 */
export const polishTextWithAI = Effect.fn('polishTextWithAI')(
  function* (text: string, roots: WorkspaceRoots) {
    const { text: responseText } = yield* helperCall(
      roots.config,
      { userPrompt: POLISH_PROMPT_PREFIX + text },
      // A draft polish serves no run and no agent category.
      { agentName: 'polish', runId: null },
    );
    const corrected = extractTextFromTag(responseText, 'corrected_text');
    // An empty answer would erase the draft it is meant to correct.
    const polished = (corrected ?? responseText).trim();
    if (polished === '')
      return yield* new Rejected({ reason: 'Model returned no text.' });
    if (corrected === undefined) {
      yield* Effect.logWarning(
        'Model did not wrap response in <corrected_text> tags; using raw response',
      );
    }
    return polished;
  },
  draftFailure('Error polishing text'),
  withLogChannel(CHANNEL),
);
