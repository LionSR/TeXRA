// Node imports
import { readFileSync } from 'node:fs';

// Third-party imports
import { Schema } from 'effect';

const CliPackageManifest = Schema.Struct({
  version: Schema.NonEmptyString,
  engines: Schema.Struct({ node: Schema.NonEmptyString }),
  bugs: Schema.optional(Schema.Struct({ url: Schema.optional(Schema.String) })),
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

/** A broken manifest can be the very crash being reported. Its error has
 *  already reached stderr, so omit the tracker line in that case. */
export function formatCrashReportLine(): string | undefined {
  let bugsUrl: string | undefined;
  try {
    bugsUrl = loadCliPackageManifest().bugs?.url;
  } catch {
    return undefined;
  }
  if (!bugsUrl) return undefined;
  return `This looks like a bug — please report it at ${bugsUrl} (include the command and the message above).`;
}
