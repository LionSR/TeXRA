/**
 * The directory the host's packaged resources ship in, read for the
 * trace-viewer bundle a transcript's HTML export inlines. The process layer
 * serves it from the host's resources path
 * (`texraProcessLayer`); a process that ships none (a suite) serves nothing,
 * and each reader says what it cannot do without them.
 */
import { Context } from 'effect';

/** The packaged resources root; `undefined` where none ships. */
export const ResourcesRoot = Context.Reference<string | undefined>(
  '@texra-ai/texra/hosts/ResourcesRoot',
  { defaultValue: () => undefined },
);
