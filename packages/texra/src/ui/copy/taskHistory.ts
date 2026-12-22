import {
  isWorking,
  needsUser,
  type RunView,
} from '@texra-ai/worldline/schemas';

import { dayHeading } from './format';
import { runStatusLabel } from './runStatus';

/** Whether a task is at work: its own turn, or an agent under it. */
export const isAtWork = (run: RunView): boolean =>
  isWorking(run) || run.rollup.running > 0;

const rank = (run: RunView): number =>
  needsUser(run) ? 0 : isAtWork(run) ? 1 : 2;

/** Orders past tasks as a person looks for them: what waits for them, what is
 *  at work, then the newest. */
export const compareTasks = (a: RunView, b: RunView): number =>
  rank(a) - rank(b) || b.lastTimestamp - a.lastTimestamp;

/** The heading a task goes under in that order: what it waits for or is
 *  doing, else the day it last ran. */
export function taskHeading(run: RunView, nowMs: number): string {
  if (needsUser(run)) return runStatusLabel('waitingOnUser');
  if (isAtWork(run)) return runStatusLabel('running');
  return dayHeading(run.lastTimestamp, nowMs);
}
