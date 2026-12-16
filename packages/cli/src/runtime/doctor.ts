// Node imports

// Third-party imports
import {
  Effect,
  FileSystem,
  PlatformError,
  Result,
  SemVer,
  SemVerRange,
} from 'effect';

// Local imports
import {
  formatResultCount,
  isModelOptionAvailable,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import { redactDiagnostics } from '@texra-ai/worldline/host';
import { readHomeDirectory } from '@texra-ai/worldline/node';
import type { CliNdjsonRecord } from '@cli/schemas/cliOutput';
import { latexToolchainHealth } from '@texra/latex/latexToolchain';
import type { UsageLoggingOptOut } from '@texra/telemetry/UsageLogService';
import { usageLoggingTurnOff } from '@texra/telemetry/telemetryNotice';
import { workspaceTexraConfigPath } from '@texra/platform/defaults/nodeStorage';
import {
  installAdvice,
  LATEX_DEPENDENCIES,
} from '@texra/shared/constants/latexToolchain';
import { osPlatformOf } from '@texra/shared/osPlatform';
import {
  TELEMETRY_ENABLED_SETTING,
  TEXRA_SETTINGS,
  USAGE_LOGGING_SENDS,
} from '@texra/shared/settings/texraSettings';

// Local file imports
import { NO_RUNNABLE_MODEL_COPY } from './models/modelAccess';
import { writeCliResult } from './platform/output';
import { writeTextStderr } from './platform/logSinks';
import { createCliStyle } from './terminal/style';
import { SUBSCRIPTION_LOGIN_HINT } from './models/subscriptionLogin';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { CliContext } from './platform/cliContext';
import { readCliNodeRange } from './platform/cliManifest';
import type { CliStyle } from './terminal/style';
import type { ModelOptionData } from '@texra/shared/pickerOptions';

type DoctorCheckStatus = 'pass' | 'warn' | 'fail' | 'skip';

interface DoctorCheck {
  readonly id: string;
  readonly name: string;
  readonly status: DoctorCheckStatus;
  readonly message: string;
  readonly hint?: string;
}

export interface DoctorReport {
  readonly ok: boolean;
  readonly checks: readonly DoctorCheck[];
}

/** What one check found; the report names the row it fills. */
type DoctorVerdict = Omit<DoctorCheck, 'id' | 'name'>;

/**
 * The probes only the CLI root can build: platform init either failed
 * (`degraded`, which skips the checks that need it) or produced the stores
 * and runtime they read (`ready`).
 */
type DoctorInput =
  | { readonly kind: 'degraded'; readonly initError: Error }
  | {
      readonly kind: 'ready';
      readonly modelAccessList: Effect.Effect<
        readonly ModelOptionData[],
        Error
      >;
      readonly usageLoggingOptOut: Effect.Effect<UsageLoggingOptOut>;
    };

type ReadyDoctorInput = Extract<DoctorInput, { kind: 'ready' }>;

/** A failed check whose hint is the error it failed with. */
function failedWith(message: string, error: unknown): DoctorVerdict {
  return { status: 'fail', message, hint: toErrorMessage(error) };
}

function checkNode(version: string): DoctorVerdict {
  const range = readCliNodeRange();
  const parsed = SemVer.parse(version);
  if (
    Result.isSuccess(parsed) &&
    SemVerRange.matches(SemVerRange.parseUnsafe(range), parsed.success)
  ) {
    return { status: 'pass', message: `Node ${version}` };
  }
  return {
    status: 'fail',
    message: `Node ${version || 'unknown'} is outside the supported range.`,
    hint: `Install Node ${range} before running TeXRA CLI.`,
  };
}

/**
 * `read` is for directories the CLI only loads from: the packaged resources
 * root is root-owned after `sudo npm install -g`, the norm on Linux and WSL
 * with a system-wide Node prefix, so demanding write access fails a healthy
 * install.
 */
type DirectoryAccess = 'read' | 'readwrite';

function checkDirectory(
  dir: string,
  access: DirectoryAccess,
): Effect.Effect<DoctorVerdict, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(dir);
    if (info.type !== 'Directory') {
      return {
        status: 'fail',
        message: `${dir} exists but is not a directory.`,
      } satisfies DoctorVerdict;
    }
    yield* fs.access(dir, {
      readable: true,
      writable: access === 'readwrite',
    });
    return { status: 'pass', message: dir } satisfies DoctorVerdict;
  }).pipe(
    Effect.catch((failure: PlatformError.PlatformError) =>
      Effect.succeed(
        failedWith(
          access === 'readwrite'
            ? `${dir} is not readable and writable.`
            : `${dir} is not readable.`,
          failure,
        ),
      ),
    ),
  );
}

function checkModels(deps: ReadyDoctorInput): Effect.Effect<DoctorVerdict> {
  return deps.modelAccessList.pipe(
    Effect.map((models): DoctorVerdict => {
      const available = models.filter(isModelOptionAvailable);
      if (available.length > 0) {
        return {
          status: 'pass',
          message: `${formatResultCount(available.length, 'model')} available.`,
        };
      }
      return {
        status: 'fail',
        message: NO_RUNNABLE_MODEL_COPY,
        hint: `Run \`texra models list --all\` to inspect access, sign in with ${SUBSCRIPTION_LOGIN_HINT}, or add a provider API key with \`texra setup\`.`,
      };
    }),
    Effect.catch((error) =>
      Effect.succeed(
        failedWith('Could not compute model availability.', error),
      ),
    ),
  );
}

function checkLatex(): Effect.Effect<
  DoctorCheck[],
  never,
  ChildProcessSpawner
> {
  const platform = osPlatformOf(process.platform);
  return latexToolchainHealth().pipe(
    Effect.map(({ compiler, tools }) => {
      const checks: DoctorCheck[] = [];
      if (!compiler) {
        const { label, installs } = LATEX_DEPENDENCIES.compiler;
        checks.push({
          id: 'latex.compiler',
          name: 'LaTeX compiler',
          status: 'fail',
          message: 'No supported LaTeX compiler was found on PATH.',
          hint: installAdvice(label, installs, platform).guide,
        });
      }
      checks.push(
        ...tools.map((tool): DoctorCheck => {
          const row = { id: `latex.${tool.name}`, name: `LaTeX ${tool.name}` };
          if (tool.installed) {
            return { ...row, status: 'pass', message: tool.purpose };
          }
          return {
            ...row,
            status: tool.required ? 'fail' : 'warn',
            message: `${tool.name} was not found on PATH.`,
            hint: installAdvice(tool.name, [tool.name], platform).guide,
          };
        }),
      );
      return checks;
    }),
  );
}

function checkConfig(
  context: CliContext,
): Effect.Effect<DoctorVerdict, never, FileSystem.FileSystem> {
  // The project file the config provider layers over the user file. Its
  // readability is asked here rather than carried on the context: the provider
  // answers with values, and this check is the one caller that needs the path.
  const filePath = workspaceTexraConfigPath(context.cwd);
  return FileSystem.FileSystem.use((fs) =>
    fs.access(filePath, { readable: true }),
  ).pipe(
    Effect.as(true),
    // The probe's answer, not a swallowed failure: an unreadable file is
    // exactly the `skip` row below, and it is reported there.
    Effect.catch((_: PlatformError.PlatformError) => Effect.succeed(false)),
    Effect.map((readable): DoctorVerdict => {
      const warnings = [
        ...context.configDegradations,
        ...context.configWarnings,
      ];
      if (warnings.length > 0) {
        return {
          status: 'warn',
          message: `Project config has warnings: ${filePath}`,
          hint: warnings.join(' '),
        };
      }
      if (!readable) {
        return {
          status: 'skip',
          message: 'No readable project CLI config file found.',
          hint: 'Optional defaults may be placed in .texra/config.json.',
        };
      }
      return { status: 'pass', message: `Project config: ${filePath}` };
    }),
  );
}

/**
 * What TeXRA reports about the user's own usage, and how to stop it.
 *
 * `doctor` is where a user goes to see what the CLI is doing, and usage logging
 * is the one thing it does that leaves the machine without being asked for. The
 * wording states what is in a record and how to switch it off.
 */

/** The setting's key as the config file stores it, which the check names
 *  when the setting is what switched usage logging off. */
const TELEMETRY_STORED_KEY = TEXRA_SETTINGS.catalog.storedKey(
  TELEMETRY_ENABLED_SETTING.key,
);

function checkTelemetry(deps: ReadyDoctorInput): Effect.Effect<DoctorVerdict> {
  return deps.usageLoggingOptOut.pipe(
    Effect.map((optOut): DoctorVerdict => {
      if (optOut?.source === 'environment') {
        return { status: 'skip', message: `Off (${optOut.envVar} is set).` };
      }
      if (optOut?.source === 'setting') {
        return { status: 'skip', message: `Off (${TELEMETRY_STORED_KEY}).` };
      }
      return {
        status: 'pass',
        message: `On. ${USAGE_LOGGING_SENDS}`,
        hint: usageLoggingTurnOff(TEXRA_SETTINGS.catalog),
      };
    }),
    // A config store that throws reports as this check's failure.
    Effect.catchDefect((cause) =>
      Effect.succeed(
        failedWith('Could not read the usage-logging setting.', cause),
      ),
    ),
  );
}

type DoctorServices = FileSystem.FileSystem | ChildProcessSpawner;

export const buildDoctorReport = Effect.fn('buildDoctorReport')(function* (
  context: CliContext,
  input: DoctorInput,
): Effect.fn.Return<DoctorReport, never, DoctorServices> {
  // A platform-init failure takes out every dependency-based check
  // (models/telemetry), so surface it once here rather than as N
  // unrelated-looking failures. The checks that do not need the platform
  // (node, workspace, resources, LaTeX, config) still run.
  // The checks are independent, so they run at once; the rows keep their
  // order.
  const [workspace, resources, sessionDependentChecks, latex, config] =
    yield* Effect.all(
      [
        checkDirectory(context.cwd, 'readwrite'),
        checkDirectory(context.resourcesPath, 'read'),
        input.kind === 'ready'
          ? Effect.all([checkModels(input), checkTelemetry(input)], {
              concurrency: 'unbounded',
            }).pipe(
              Effect.map(([models, telemetry]): DoctorCheck[] => [
                { id: 'models', name: 'Models', ...models },
                { id: 'telemetry', name: 'Usage logging', ...telemetry },
              ]),
            )
          : Effect.succeed([
              {
                id: 'platform',
                name: 'Platform init',
                ...failedWith(
                  'Could not initialize the TeXRA platform.',
                  input.initError,
                ),
              },
            ]),
        checkLatex(),
        checkConfig(context),
      ],
      { concurrency: 'unbounded' },
    );
  const checks: DoctorCheck[] = [
    { id: 'node', name: 'Node.js', ...checkNode(process.versions.node) },
    { id: 'workspace', name: 'Project', ...workspace },
    { id: 'resources', name: 'Packaged resources', ...resources },
    ...sessionDependentChecks,
    ...latex,
    { id: 'config', name: 'Config', ...config },
  ];
  return {
    ok: !checks.some((check) => check.status === 'fail'),
    checks,
  };
});

function formatDoctorText(
  report: DoctorReport,
  style: CliStyle,
  redact: (text: string) => string,
): string {
  const marker: Record<DoctorCheckStatus, string> = {
    pass: style.success('PASS'),
    warn: style.warn('WARN'),
    fail: style.error('FAIL'),
    skip: style.muted('SKIP'),
  };
  return report.checks
    .map((check) => {
      const head = `${marker[check.status]} ${check.name}: ${redact(check.message)}`;
      if (!check.hint) return head;
      // Install advice runs over several lines; each sits under the marker
      // column, and a blank line between its steps stays blank.
      const hint = redact(check.hint)
        .split('\n')
        .map((line) => (line ? `     ${style.muted(line)}` : ''))
        .join('\n');
      return `${head}\n${hint}`;
    })
    .join('\n');
}

function doctorNdjsonRecords(report: DoctorReport): readonly CliNdjsonRecord[] {
  return [
    ...report.checks.map((check): CliNdjsonRecord => ({
      kind: 'doctor-check',
      ...check,
    })),
    { kind: 'doctor-summary', ok: report.ok },
  ];
}

export function writeDoctorReport(
  context: CliContext,
  report: DoctorReport,
): void {
  // A failing report's text goes to stderr (clig.dev); each stream's own
  // color gate. One stderr-keyed gate leaked ANSI into `doctor | cat` and
  // stripped color from `doctor 2>/dev/null`.
  // The text report is what gets pasted into a bug report, so it masks what
  // the desktop's log viewer masks.
  const redact = (text: string) =>
    redactDiagnostics(text, {
      home: Result.getOrUndefined(readHomeDirectory()),
      workspace: context.cwd,
    });
  if (context.outputFormat === 'text' && !report.ok) {
    writeTextStderr(
      formatDoctorText(
        report,
        createCliStyle(context.stderrColorEnabled),
        redact,
      ),
    );
    return;
  }
  writeCliResult(context.outputFormat, {
    json: report,
    ndjson: doctorNdjsonRecords(report),
    text: formatDoctorText(
      report,
      createCliStyle(context.stdoutColorEnabled),
      redact,
    ),
  });
}
