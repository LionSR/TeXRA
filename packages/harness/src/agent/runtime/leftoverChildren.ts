/**
 * What a process that exited left below a run, ended as the run resumes
 * (`endLeftoverChildren`): a child, or a child's child, left with no end is
 * reported to its parent once, as an unknown outcome, and can be continued
 * with a message like any ended run. Left alone: a run live here, with what
 * is below it, and one that ended.
 */
import { Effect } from 'effect';

import { Inbox } from '@agent/followUp/Inbox';
import { endRunRows } from '@agent/storage/runLifecycle';
import { DELIVERY_ATTRIBUTE, DELIVERY_FAMILY } from '@shared/deliveryTags';
import { NESTED_NOUNS, RUN_OUTCOME } from '@shared/schemas';
import {
  requireRun,
  runViewOf,
  type RunView,
} from '@shared/session/sessionView';
import { SessionViewAccess } from '@shared/session/runHistory';

import { AgentRun } from './run/AgentRun';
import { RunRegistry } from './runRegistry';

/** The family a child's kind delivers in. */
const FAMILY_OF = {
  process: DELIVERY_FAMILY.background,
  script: DELIVERY_FAMILY.script,
  agent: DELIVERY_FAMILY.subagent,
} as const;

/** End each interrupted child after its descendants, oldest sibling
 *  first. A run still held here resumes its own children. */
export const endLeftoverChildren = Effect.fn('endLeftoverChildren')(
  function* () {
    const parent = yield* AgentRun;
    const registry = yield* RunRegistry;
    const view = yield* (yield* SessionViewAccess).latest;
    const root = runViewOf(view, parent.runId);
    if (!root?.rollup.open) return;
    const below: RunView[] = [];
    // Reversing this newest-first visit puts every child before its parent.
    const pending = root.childIds.toReversed();
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (registry.get(id) !== undefined) continue;
      const child = requireRun(view, id);
      if (child.outcome === null) below.push(child);
      if (!child.rollup.open) continue;
      for (const next of child.childIds.toReversed()) pending.push(next);
    }

    const inbox = yield* Inbox;
    const interrupted = new Set(below.map((child) => child.id));
    for (const child of below.reverse()) {
      yield* endRunRows(child.id, (facts) => {
        // A report may wake a parent. An id may also have been reused.
        if (
          registry.get(child.id) !== undefined ||
          facts.end !== null ||
          (facts.activation?.commit ?? facts.start?.commit) !==
            (child.activation ?? child.createdAt)
        )
          return null;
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
        return {
          outcome: RUN_OUTCOME.FAILED,
          error: { kind: 'unexpected', message },
          report: delivery,
        };
      }).pipe(
        Effect.map((ended) => {
          // A child being ended here keeps its own children's reports for
          // a later resume. Other recipients can read them now.
          if (ended?.delivered.length)
            inbox.delivered(
              undefined,
              ended.delivered.filter((id) => !interrupted.has(id)),
            );
        }),
        Effect.uninterruptible,
      );
    }
  },
);
