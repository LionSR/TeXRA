import { isAbsolute } from 'pathe';

import { isRunId } from './identifiers';

/** The directory of a storage root that holds a directory for each run. */
export const RUNS_DIR = 'executions';

/** The entry of a run's directory that holds its scratch files. */
export const RUN_SCRATCH = 'scratch';

const SCRATCH_FILE = new RegExp(`/${RUNS_DIR}/([^/]+)/${RUN_SCRATCH}/.`);

/**
 * Whether a path a call recorded, with forward slashes, is a file in a run's
 * scratch directory. The names on the path tell, because a view holds no
 * storage root. A file of the project is recorded relative to the project.
 */
export function isScratchFile(path: string): boolean {
  const id = SCRATCH_FILE.exec(path)?.[1];
  return isAbsolute(path) && id !== undefined && isRunId(id);
}
