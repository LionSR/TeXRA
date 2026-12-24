import { Context } from 'effect';

/**
 * Where an arXiv download reports its progress: a message, and how many
 * percent of the work was done since the last report. A host that shows
 * progress provides it for the download's scope (the extension's
 * notification, which adds the increments up and stops at 100); by default
 * nothing listens, as for a tool call.
 */
export const LatexProgress = Context.Reference<
  (message: string, increment: number) => void
>('@texra-ai/texra/latex/LatexProgress', {
  defaultValue: () => () => undefined,
});
