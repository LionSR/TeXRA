// Node imports
import { readFileSync } from 'node:fs';

// Third-party imports
import { Schema } from 'effect';

const CliPackageManifest = Schema.Struct({
  version: Schema.NonEmptyString,
  engines: Schema.Struct({ node: Schema.NonEmptyString }),
});
type CliPackageManifest = typeof CliPackageManifest.Type;

const decodeCliPackageManifest = Schema.decodeUnknownSync(
  Schema.fromJsonString(CliPackageManifest),
);

let cachedManifest: CliPackageManifest | undefined;

/** The build stamps these facts into each bundle. A source run reads the
 *  CLI package itself. A malformed manifest is a broken build or checkout. */
function loadCliPackageManifest(): CliPackageManifest {
  cachedManifest ??= decodeCliPackageManifest(
    process.env.TEXRA_CLI_MANIFEST ??
      readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
  );
  return cachedManifest;
}

/** The version the command parser and invocation report. */
export const readCliVersion = () => loadCliPackageManifest().version;

/** Use npm's engine constraint for the Node check in `texra doctor`. */
export const readCliNodeRange = () => loadCliPackageManifest().engines.node;
