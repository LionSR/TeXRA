// Third-party imports
import { Effect, FileSystem, Result, SemVer, SemVerRange } from 'effect';

// Local imports
import {
  formatResultCount,
  isModelOptionAvailable,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import { redactDiagnostics } from '@texra-ai/worldline/host';
import { readHomeDirectory } from '@texra-ai/worldline/node';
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
import {
  CLI_SETUP_RECOVERY,
  NO_RUNNABLE_MODEL_COPY,
} from './models/modelAccess';
import { writeCliResult } from './platform/output';
import { writeTextStderr } from './platform/logSinks';
import { createCliStyle } from './terminal/style';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { CliContext } from './platform/cliContext';
import { readCliNodeRange } from './platform/cliManifest';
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

/** `write`: whether the CLI writes there too. The packaged resources root is
 *  root-owned after `sudo npm install -g`, so demanding write access to it
 *  would fail a healthy install. */
const checkDirectory = (
  dir: string,
  write: boolean,
): Effect.Effect<DoctorVerdict, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.stat(dir);
    if (info.type !== 'Directory')
      return {
        status: 'fail' as const,
        message: `${dir} exists but is not a directory.`,
      };
    yield* fs.access(dir, { readable: true, writable: write });
    return { status: 'pass' as const, message: dir };
  }).pipe(
    Effect.catch((failure) =>
      Effect.succeed(
        failedWith(
          `${dir} is not readable${write ? ' and writable' : ''}.`,
          failure,
        ),
      ),
    ),
  );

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
        hint: CLI_SETUP_RECOVERY,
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
  const filePath = workspaceTexraConfigPath(context.cwd);
  return FileSystem.FileSystem.use((fs) =>
    fs.access(filePath, { readable: true }),
  ).pipe(
    Effect.as(true),
    // The probe's answer: an unreadable file is the `skip` row below.
    Effect.catch(() => Effect.succeed(false)),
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

function checkTelemetry(deps: ReadyDoctorInput): Effect.Effect<DoctorVerdict> {
  return deps.usageLoggingOptOut.pipe(
    Effect.map((optOut): DoctorVerdict => {
      if (optOut?.source === 'environment') {
        return { status: 'skip', message: `Off (${optOut.envVar} is set).` };
      }
      if (optOut?.source === 'setting') {
        return {
          status: 'skip',
          message: `Off (${TEXRA_SETTINGS.catalog.storedKey(TELEMETRY_ENABLED_SETTING.key)}).`,
        };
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

export const buildDoctorReport = Effect.fn('buildDoctorReport')(function* (
  context: CliContext,
  input: DoctorInput,
): Effect.fn.Return<
  DoctorReport,
  never,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  // A failed platform takes out every check that reads it (models, usage
  // logging), so it is one row rather than several unrelated-looking ones.
  const [workspace, resources, sessionDependentChecks, latex, config] =
    yield* Effect.all(
      [
        checkDirectory(context.cwd, true),
        checkDirectory(context.resourcesPath, false),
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

export function writeDoctorReport(
  context: CliContext,
  report: DoctorReport,
): void {
  // A failing report's text goes to stderr (clig.dev), under that stream's
  // own color gate.
  const toStderr = context.outputFormat === 'text' && !report.ok;
  const style = createCliStyle(
    toStderr ? context.stderrColorEnabled : context.stdoutColorEnabled,
  );
  const marker: Record<DoctorCheckStatus, string> = {
    pass: style.success('PASS'),
    warn: style.warn('WARN'),
    fail: style.error('FAIL'),
    skip: style.muted('SKIP'),
  };
  // The text report is what gets pasted into a bug report, so it masks what
  // the desktop's log viewer masks.
  const redact = (text: string) =>
    redactDiagnostics(text, {
      home: Result.getOrUndefined(readHomeDirectory()),
      workspace: context.cwd,
    });
  const text = report.checks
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
  if (toStderr) return writeTextStderr(text);
  writeCliResult(context.outputFormat, {
    json: report,
    ndjson: [
      ...report.checks.map((check) => ({
        kind: 'doctor-check' as const,
        ...check,
      })),
      { kind: 'doctor-summary', ok: report.ok },
    ],
    text,
  });
}
