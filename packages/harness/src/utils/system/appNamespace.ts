/**
 * The embedding app's name for what the harness persists and reads from the
 * environment: the settings catalog's namespace (`texra` for TeXRA), served
 * once per process from that catalog. The harness spells no product itself,
 * so an embedder's store file and variables carry the embedder's word.
 */
import { Context } from 'effect';

/** The settings catalog's namespace, as the process serves it. */
export class AppNamespace extends Context.Service<AppNamespace, string>()(
  '@texra-ai/worldline/AppNamespace',
) {}

/** The project history format, shared by its filename and hosts that attach to a running service. */
export const PROJECT_SCHEMA_VERSION = 109;
export const PROJECT_STORE_FORMAT = `project-v${PROJECT_SCHEMA_VERSION}`;

/** The app's variable for `name`: `<NAMESPACE>_<NAME>`. */
export const appEnvName = (namespace: string, name: string): string =>
  `${namespace.toUpperCase()}_${name}`;
