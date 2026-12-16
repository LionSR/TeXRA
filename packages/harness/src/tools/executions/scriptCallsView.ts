/**
 * Bounded projection of a background script's calls for the executions
 * tool's `/executions/{id}` summary: the slice worth a model's context, with
 * what it omitted reported so the reader knows the view is truncated.
 */

// Local imports
import type { ScriptCallCard } from '@shared/session/database';
import { appendHead } from '@utils/text/appendTail';

const MAX_ENTRIES = 8;
const TEXT_LENGTH = 160;

function compactText(value: string): string {
  return appendHead('', value, TEXT_LENGTH);
}

/** A background script's calls by section, bounded for a model's context:
 *  sections still working first, then those with a failure, then issue
 *  order; within a section, the calls needing attention first. */
export function scriptCallsView(
  calls: readonly ScriptCallCard[],
  live: boolean,
): unknown {
  const unfinished = live ? 'running' : 'interrupted';
  const status = (call: ScriptCallCard) =>
    call.status === 'unfinished' ? unfinished : call.status;
  const rank = (call: ScriptCallCard) => {
    if (call.status === 'unfinished') return 0;
    if (call.status === 'failed') return 1;
    return 2;
  };
  const sections = [
    ...Map.groupBy(calls, (call) => call.section ?? '').entries(),
  ].map(([title, members]) => ({
    title,
    members,
    rank: members.reduce((best, member) => Math.min(best, rank(member)), 2),
  }));
  const shown = sections
    .toSorted((left, right) => left.rank - right.rank)
    .slice(0, MAX_ENTRIES);
  const callView = (call: ScriptCallCard) => ({
    seq: call.seq,
    tool: call.toolName,
    status: status(call),
    ...('reusedFrom' in call && { reusedFrom: call.reusedFrom }),
    ...('error' in call && { error: compactText(call.error) }),
  });
  return {
    calls: calls.length,
    sections: shown.map(({ title, members }) => {
      const listed = members
        .toSorted((left, right) => rank(left) - rank(right))
        .slice(0, MAX_ENTRIES);
      return {
        title: title === '' ? null : compactText(title),
        calls: listed.map(callView),
        ...(members.length > listed.length && {
          omittedCalls: members.length - listed.length,
        }),
      };
    }),
    ...(sections.length > shown.length && {
      omittedSections: sections.length - shown.length,
    }),
    responseBounds: {
      maxSections: MAX_ENTRIES,
      maxCallsPerSection: MAX_ENTRIES,
    },
  };
}
