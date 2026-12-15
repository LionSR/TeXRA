/**
 * What a process that exited left below a run, ended as the run resumes
 * (`endLeftoverChildren`): a child, or a child's child, left with no end is
 * reported to its parent once, as an unknown outcome, and can be continued
 * with a message like any ended run. Left alone: a run live here, with what
 * is below it, and one that ended.
 */
import { Effect } from 'effect';

import { endRunRows } from '@agent/storage/runLifecycle';
import { DELIVERY_ATTRIBUTE, DELIVERY_FAMILY } from '@shared/deliveryTags';
import { NESTED_NOUNS, RUN_OUTCOME, type RunId } from '@shared/schemas';
import {
  runViewOf,
  childRuns,
  type RunView,
} from '@shared/session/sessionView';
import { SessionViewAccess, SessionLog } from '@shared/session/runHistory';

import { AgentRun } from './run/AgentRun';
import { RunRegistry } from './runRegistry';

/** The family a child's kind delivers in. */
const FAMILY_OF = {
  process: DELIVERY_FAMILY.background,
  script: DELIVERY_FAMILY.script,
  agent: DELIVERY_FAMILY.subagent,
} as const;

/**
 * Tell its parent that `child`'s work was interrupted and its outcome is
 * unknown: the child ends failed with the notice as its report, which its
 * end delivers.
 */
const reportInterrupted = Effect.fn('reportInterrupted')(function* (
  child: RunView,
) {
  const noun = NESTED_NOUNS[child.identity.kind];
  const message = `The process running this ${noun} stopped before it finished, so its outcome is unknown. Check what it changed before running it again.`;
  const delivery = {
    family: FAMILY_OF[child.identity.kind],
    runId: child.id,
    attributes:
      child.command === null
        ? []
        : [{ name: DELIVERY_ATTRIBUTE.command, value: child.command }],
    message,
  };
  yield* endRunRows({
    runId: child.id,
    outcome: RUN_OUTCOME.FAILED,
    error: { kind: 'unexpected', message },
    report: delivery,
  });
});

/** The one closer of what a process that exited left of `run`, a run
 *  below the resuming one: one with no end, and no fiber here driving it,
 *  is reported interrupted. */
const closeLeftoverRun = Effect.fn('closeLeftoverRun')(function* (
  run: RunView,
) {
  if ((yield* RunRegistry).get(run.id) !== undefined) return;
  const facts = yield* (yield* SessionLog).facts(run.id);
  if (facts === null || facts.end !== null) return;
  yield* reportInterrupted(run);
});

/** {@link closeLeftoverRun} of every run below the resuming one
 *  (`AgentRun`), each after the runs below it, so a child the dead process
 *  left takes its own children's ends with it. A run a fiber here holds is
 *  left with what is below it: its own activation ended those. */
export const endLeftoverChildren = Effect.fn('endLeftoverChildren')(
  function* () {
    const parent = yield* AgentRun;
    const registry = yield* RunRegistry;
    // The listing with this run's activation applied.
    const view = yield* (yield* SessionViewAccess).latest;
    const below: RunView[] = [];
    const visit = (id: RunId): void => {
      const run = runViewOf(view, id);
      if (!run) return;
      for (const child of childRuns(view, run).toReversed()) {
        if (registry.get(child.id) !== undefined) continue;
        visit(child.id);
        if (child.outcome === null) below.push(child);
      }
    };
    visit(parent.runId);
    for (const run of below) yield* closeLeftoverRun(run);
  },
);
