/**
 * The directory the host's packaged resources ship in, read for the
 * trace-viewer bundle a transcript's HTML export inlines and the sample
 * project the extension copies. The process layer serves it from the
 * resources path each host checks before it builds its runtime
 * (`checkResourcesPath`, `texraProcessLayer`).
 */
import { Context } from 'effect';

/** The packaged resources root. */
export class ResourcesRoot extends Context.Service<ResourcesRoot, string>()(
  '@texra-ai/texra/hosts/ResourcesRoot',
) {}
