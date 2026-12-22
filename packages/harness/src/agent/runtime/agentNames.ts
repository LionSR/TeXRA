/**
 * What a child agent is called: a name no other run of its conversation has,
 * so a person and the other agents can tell two children apart without their
 * ids. Its launch records it (`run.start.identity`), and every listing,
 * message and report reads it from there. The agent it runs
 * (`AgentConfig.label`), which hooks match on, stays as launched.
 */
import { Effect } from 'effect';

import { RunRegistry } from '@agent/runtime/runRegistry';
import type { RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { descendantRuns, runViewOf } from '@shared/session/sessionView';

/** Names for children whose launch gave none, in the order they are used. */
const STARS = Object.freeze([
  'Vega',
  'Rigel',
  'Altair',
  'Deneb',
  'Antares',
  'Spica',
  'Capella',
  'Procyon',
  'Arcturus',
  'Regulus',
  'Polaris',
  'Aldebaran',
  'Bellatrix',
  'Fomalhaut',
  'Achernar',
  'Canopus',
]);

/**
 * Claim a name for the child `parentId` is about to launch: `wanted`, or a
 * star's name when the launch gave none, with a number once it is taken
 * ("reviewer", "reviewer 2").
 */
export const nameChild = Effect.fn('nameChild')(function* (
  parentId: RunId,
  wanted: string | null | undefined,
) {
  const runs = yield* RunRegistry;
  const view = yield* (yield* SessionViewAccess).latest;
  const root = runViewOf(view, parentId)?.rootId ?? parentId;
  const taken = runs.childNames(root, () =>
    Array.from(descendantRuns(view, root).values(), ({ label }) => label),
  );
  const given = wanted?.trim();
  const bases = given ? [given] : STARS;
  for (let round = 1; ; round += 1)
    for (const base of bases) {
      const name = round === 1 ? base : `${base} ${round}`;
      if (taken.has(name)) continue;
      taken.add(name);
      return name;
    }
});
