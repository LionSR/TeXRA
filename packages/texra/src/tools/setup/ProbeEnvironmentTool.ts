// Standard library imports
import * as path from 'node:path';

// Third-party imports
import * as os from 'node:os';
import { Effect, Predicate, Result, Schema } from 'effect';

// Local imports
import { API_KEY_PROVIDER_IDS, apiKeyEntry, apiKey } from '@texra-ai/llm';
import { SubscriptionAccounts } from '@texra-ai/llm/node';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import { modelOptionsFor } from '@texra-ai/worldline/host';
import { ToolContext } from '@texra-ai/worldline/plugins';
import {
  CommandDirs,
  commandPath,
  homeDirectory,
  userShell,
} from '@texra-ai/worldline/node';
import {
  executed,
  defineTool,
  Secrets,
  withLogChannel,
  optionalInput,
} from '@texra-ai/worldline/plugins';
import { probeLatexTools } from '@texra/latex/latexToolchain';
import { EditorIntegration } from '@texra/hosts/editorIntegration';
import {
  readSetupModels,
  setupLaunchModelOf,
} from '@texra/model/setupCredentialAccess';
import {
  IMAGE_LATEX_TOOLS,
  IMAGE_TOOL_LABEL,
  LATEX_TOOL_ENTRIES,
  LATEX_WORKSHOP_EXT_ID,
  type LatexToolName,
  missingLatexTools,
  PROBED_LATEX_TOOLS,
} from '@texra/shared/constants/latexToolchain';
import { findCommand } from '@texra/utils/system/binaryResolver';
import { detectPackageManager } from '@texra/utils/system/toolChecks';

import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local file imports

import { SetupHost } from './platform';

const CHANNEL = 'Setup Credentials';
/**
 * A command name the recheck may search for: its first character
 * alphanumeric, which refuses punctuation-only tokens like `"."` or `".."`
 * that would otherwise path-join through the common-paths search to existing
 * directories (e.g. `/usr/bin/.`) and verify as installed.
 */
const TOOL_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]*$/;

const ProbeEnvironmentInputSchema = Schema.Struct({
  tool: optionalInput(
    Schema.Trim.check(
      Schema.isMinLength(1, {
        message:
          'tool must be a non-empty command name (e.g. "pdflatex"). Call probe_environment with no arguments for the full report.',
      }),
    ).check(
      // The image-capability label is accepted as an alias, since that is
      // how the full report names a missing image tool.
      Schema.makeFilter(
        (name) => name === IMAGE_TOOL_LABEL || TOOL_NAME.test(name),
        {
          message: `Invalid tool name. Must start with an alphanumeric character; only \`A-Za-z0-9._+-\` are allowed thereafter (or the alias "${IMAGE_TOOL_LABEL}").`,
        },
      ),
    ),
    'If provided, re-checks just this one tool on PATH (e.g. "pdflatex") and answers in one line. Otherwise returns the full JSON report.',
  ),
});

type ProbeInput = typeof ProbeEnvironmentInputSchema.Type;

const OPTIONAL_TOOLS = ['git', 'node', 'python3'] as const;

/** Installation status of one probed tool, with its path when discoverable. */
interface ToolStatus {
  readonly name: string;
  readonly installed: boolean;
  readonly path: string | undefined;
}

/**
 * Whether one tool is installed: a catalog tool as the toolchain probe
 * reports it, any other binary (`node`, `python3`, one the user asks about)
 * by a PATH search, which also supplies the path presented beside the flag.
 */
const locateTool = Effect.fn('locateTool')(function* (
  name: string,
): Effect.fn.Return<ToolStatus, never, ChildProcessSpawner> {
  if (Object.hasOwn(LATEX_TOOL_ENTRIES, name)) {
    // cast: `hasOwn` just found `name` among the catalog's keys.
    const { tools } = yield* probeLatexTools([name as LatexToolName]);
    return tools[0];
  }
  const found = yield* findCommand(name);
  return { name, installed: found !== null, path: found?.resolvedPath };
});

/** The names the report gives missing requirements: the image tools as the
 *  one entry {@link IMAGE_TOOL_LABEL}, since either one satisfies it. */
const reportedNames = (missing: readonly string[][]): string[] =>
  missing.map((tools) => tools.join('/'));

/** Every probed tool, as the report names it when all are missing. */
const PROBED_TOOL_NAMES = reportedNames(
  missingLatexTools(
    PROBED_LATEX_TOOLS.map((name) => ({ name, installed: false })),
  ),
).join(', ');

/**
 * The fallback for a probe whose failure is not its negative answer: log the
 * cause at warn and report `value`, so advice built on it never mistakes an
 * unanswered check for a "no".
 */
const probeFallback =
  <const V>(label: string, value: V) =>
  (failure: { readonly message: string }) =>
    Effect.logWarning(`${label}: ${failure.message}`).pipe(
      withLogChannel(CHANNEL),
      Effect.as(value),
    );

/**
 * The setup launch and its subscription report use the same model choices.
 * Only account state that the choices leave open needs a separate lookup.
 * No account identifier belongs in the report.
 */
export const setupCredentialReport = Effect.fn('setupCredentialReport')(
  function* (stores: SettingsStores) {
    const models = yield* Effect.result(
      modelOptionsFor(stores).pipe(Effect.flatMap(readSetupModels)),
    );
    const hasAnyUsableCredential = yield* Effect.fromResult(models).pipe(
      Effect.flatMap(setupLaunchModelOf),
      Effect.map((model) => model !== null),
      Effect.catch(
        probeFallback('Setup credential check failed', 'unknown' as const),
      ),
    );
    if (
      Result.isSuccess(models) &&
      models.success.some(
        ({ option }) => option.usageRoute === 'chatgpt-subscription',
      )
    )
      return {
        hasAnyUsableCredential,
        chatGptSubscription: { signedIn: true, enabled: true },
      };

    // A signed-in account can be switched off. Even if routing failed,
    // the account can still tell us that the user is signed out.
    const accounts = yield* SubscriptionAccounts;
    const chatGptSubscription = yield* accounts['chatgpt-subscription']
      .getStatus()
      .pipe(
        Effect.map(({ active }) => {
          const signedIn = active?.signedIn === true;
          return signedIn && Result.isFailure(models)
            ? ('unknown' as const)
            : { signedIn, enabled: false };
        }),
        Effect.catch((failure) =>
          Effect.logWarning(
            `ChatGPT subscription probe failed (${failure._tag}).`,
          ).pipe(withLogChannel(CHANNEL), Effect.as('unknown' as const)),
        ),
      );
    return { hasAnyUsableCredential, chatGptSubscription };
  },
);

const probe = Effect.fn('ProbeEnvironmentTool.execute')(function* (
  input: ProbeInput,
) {
  if (input.tool != null) {
    const name = input.tool;
    // Accept the image-capability label as an alias since that's how the
    // full report names a missing image tool; the agent naturally reuses
    // that token.
    if (name === IMAGE_TOOL_LABEL) {
      const { tools: images } = yield* probeLatexTools(IMAGE_LATEX_TOOLS);
      const found = images.find((tool) => tool.installed);
      return executed(
        found
          ? `Verified: "${found.name}" is installed and on PATH.`
          : `Not found: none of ${IMAGE_LATEX_TOOLS.map((name) => `"${name}"`).join(', ')} is on PATH. The install may not have completed, or the shell PATH needs to be refreshed.`,
        `Verify ${IMAGE_TOOL_LABEL}: ${found ? 'ok' : 'missing'}`,
      );
    }
    const { installed: ok } = yield* locateTool(name);
    return executed(
      ok
        ? `Verified: "${name}" is installed and on PATH.`
        : `Not found: "${name}" is still missing. The install may not have completed, or the shell PATH needs to be refreshed.`,
      `Verify ${name}: ${ok ? 'ok' : 'missing'}`,
    );
  }

  const editor = yield* EditorIntegration;
  const host = yield* SetupHost;
  const secrets = yield* Secrets;
  const { roots } = (yield* ToolContext).env;

  // Where no home directory resolves (logged by `homeDirectory`), the
  // report names it unresolved, so the probe still answers.
  const homedir = (yield* homeDirectory) ?? '<unresolved>';
  const appDirs = (yield* CommandDirs)();
  const extendedPath = commandPath(appDirs);
  const pm = detectPackageManager(appDirs);
  const shell = (yield* userShell) ?? 'unknown';
  const [coreTools, optionalTools, apiKeys, setup, storedKeys] =
    yield* Effect.all(
      [
        Effect.map(probeLatexTools(PROBED_LATEX_TOOLS), ({ tools }) => tools),
        Effect.forEach(OPTIONAL_TOOLS, locateTool, {
          concurrency: 'unbounded',
        }),
        Effect.all(
          API_KEY_PROVIDER_IDS.map((provider) =>
            apiKey(secrets, provider).pipe(
              Effect.map((key) => key.origin),
              Effect.catchTag('SecretsFailed', () =>
                Effect.succeed('unknown' as const),
              ),
              Effect.map((origin) => ({ provider, origin })),
            ),
          ),
          { concurrency: 'unbounded' },
        ),
        setupCredentialReport(roots),
        secrets.listStoredKeys().pipe(
          // An unreadable store is not an empty one: the report names it
          // unavailable rather than listing no stored secrets.
          Effect.catch(
            probeFallback(
              'Credential store listing failed; reporting it unavailable',
              'unavailable' as const,
            ),
          ),
        ),
      ],
      { concurrency: 'unbounded' },
    );

  const missingCore = reportedNames(missingLatexTools(coreTools));
  const latexWorkshopInstalled = editor?.installed(LATEX_WORKSHOP_EXT_ID);

  const summary = {
    host,
    os: {
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
    },
    shell,
    home: homedir,
    path: extendedPath.split(path.delimiter).filter(Boolean),
    packageManager: pm,
    coreTools,
    optionalTools,
    missingCore,
    latexWorkshop: {
      extensionId: LATEX_WORKSHOP_EXT_ID,
      supported: latexWorkshopInstalled !== undefined,
      installed: latexWorkshopInstalled ?? false,
    },
    credentials: {
      // `anyApiKeySet` is literal — only true if at least one
      // per-provider API key is present (matches the `apiKeys`
      // array below).
      anyApiKeySet: apiKeys.some(
        (key) => key.origin === 'secret' || key.origin === 'env',
      ),
      // `hasAnyUsableCredential` is the broader "can setup launch a
      // model right now" signal — direct key or provider subscription.
      // Kept as a separate field so the agent can reason about API keys
      // separately.
      ...setup,
      apiKeys,
      // Stored entries the fields above do not name. `staleSecrets` lists,
      // by raw key name, every stored credential entry that is not counted as
      // a saved credential: an `apiKey.*` entry for no known provider, or a
      // known provider's key whose stored value is blank
      // (its origin then reads env or none, yet the store still holds it).
      // The rest is a count, since those names may carry user-derived
      // identifiers.
      storedSecrets:
        storedKeys === 'unavailable'
          ? storedKeys
          : {
              staleSecrets: storedKeys.filter((key) => {
                const provider = apiKeyEntry(key);
                if (provider === undefined) return false;
                if (provider === 'unknown') return true;
                const origin = apiKeys.find(
                  (entry) => entry.provider === provider,
                )?.origin;
                return origin === 'env' || origin === 'none';
              }),
              otherRedactedCount: storedKeys.filter(
                (key) => apiKeyEntry(key) === undefined,
              ).length,
            },
    },
  };

  const parts: string[] = [
    `OS: ${summary.os.platform}`,
    `package manager: ${summary.packageManager ?? 'none detected'}`,
    summary.missingCore.length === 0
      ? 'all core LaTeX tools installed'
      : `missing: ${summary.missingCore.join(', ')}`,
    summary.latexWorkshop.supported
      ? `LaTeX Workshop: ${summary.latexWorkshop.installed ? 'installed' : 'not installed'}`
      : 'LaTeX Workshop: not applicable',
  ];
  const origins = new Set(summary.credentials.apiKeys.map((key) => key.origin));
  const { credentials } = summary;
  const chatGptEnabled =
    credentials.chatGptSubscription !== 'unknown' &&
    credentials.chatGptSubscription.enabled;
  const creds = [
    origins.has('secret') && 'provider API key saved',
    origins.has('env') && 'provider API key in environment',
    origins.has('unknown') && 'provider API key status unavailable',
    chatGptEnabled && 'ChatGPT subscription enabled',
    credentials.chatGptSubscription === 'unknown' &&
      'ChatGPT subscription status unavailable',
    credentials.hasAnyUsableCredential === 'unknown' &&
      'credential status unavailable',
    credentials.hasAnyUsableCredential === true &&
      !credentials.anyApiKeySet &&
      !chatGptEnabled &&
      'usable credential',
    credentials.storedSecrets === 'unavailable' &&
      'credential store unreadable',
  ].filter(Predicate.isString);
  parts.push(`credentials: ${creds.length > 0 ? creds.join(' + ') : 'none'}`);
  const headline = parts.join('; ');

  return executed(
    headline +
      '\n\n<probe-json>\n' +
      JSON.stringify(summary, null, 2) +
      '\n</probe-json>',
    headline,
  );
});

/**
 * Read-only probe of the host environment: the setup assistant's one report.
 *
 * Returns a single structured JSON document covering OS, PATH, package
 * manager, core TeXRA dependencies, LaTeX Workshop extension, usable API-key
 * origins, the persisted credential store's other entries, and broader usable
 * credential status; with `tool`, a one-line PATH recheck of that tool.
 * No approval gate — purely read-only, akin to `ls` / `glob`.
 */
export const ProbeEnvironmentTool = defineTool({
  name: 'probe_environment',
  // A function of scripts: offered with the script tool, never sent.
  scriptGlobal: { positional: 'tool', withScript: true },
  description: `Probe the active host and environment and return a structured JSON summary covering host kind, OS, shell, PATH, detected package manager (brew/apt/scoop), installation status of TeXRA's core LaTeX dependencies (${PROBED_TOOL_NAMES}), the LaTeX Workshop VS Code extension, each provider API key's origin (TeXRA secrets, environment, or absent; values are never returned), ChatGPT subscription state, broader usable credential status, and the rest of TeXRA's persisted credential store (\`storedSecrets\`: \`staleSecrets\`, the stored credential entries that do not count as a saved credential (an \`apiKey.*\` entry for an unknown provider, or a known provider's key whose stored value is blank), by raw key name, and a redacted count of other secret names; \`"unavailable"\` when the store cannot be read). Recognised providers' keys can be removed with unset_api_key, and other entries only through the current host's credential-management surface. With {"tool": "<name>"}, re-checks only that tool on PATH and answers in one line (use after an install command to confirm it worked). Read-only, no approval required.`,
  schema: ProbeEnvironmentInputSchema,
  execute: probe,
});
