import { Struct } from 'effect';
import {
  isWorking,
  needsUser,
  type RunView,
} from '@texra-ai/worldline/schemas';

import { dayHeading } from './format';
import { RUN_SECTIONS, runSection } from './runStatus';

/** Whether a task is at work: its own turn, or an agent under it. */
export const isAtWork = (run: RunView): boolean =>
  isWorking(run) || run.rollup.dispatched.running > 0;

/** The section a past task is looked for in. Unlike in a list of open tasks,
 *  an idle conversation is recent, and a task an agent under it was cut in
 *  is interrupted. */
export function taskSection(run: RunView): keyof typeof RUN_SECTIONS {
  if (runSection(run) === 'waiting') return 'waiting';
  if (needsUser(run)) return 'interrupted';
  return isAtWork(run) ? 'running' : 'recent';
}

const SECTIONS = Struct.keys(RUN_SECTIONS);

/** Orders past tasks as a person looks for them: by section, then the newest. */
export const compareTasks = (a: RunView, b: RunView): number =>
  SECTIONS.indexOf(taskSection(a)) - SECTIONS.indexOf(taskSection(b)) ||
  b.lastTimestamp - a.lastTimestamp;

/** The heading a task goes under in that order: its section's, and for a
 *  recent one the day it last ran. */
export function taskHeading(run: RunView, nowMs: number): string {
  const section = taskSection(run);
  return section === 'recent'
    ? dayHeading(run.lastTimestamp, nowMs)
    : RUN_SECTIONS[section].word;
}
