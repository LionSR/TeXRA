// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, type PlatformError } from 'effect';

// Local imports
import {
  Settings,
  withLogChannel,
  type SettingsStores,
} from '@texra-ai/worldline/plugins';
import type { SettingRow } from '@texra-ai/worldline/schemas';
import {
  runTool,
  type ToolMissing,
  type ToolRunFailed,
} from '@texra/utils/system/toolChecks';
import {
  LATEX_FORMATTER_SETTING,
  LATEXINDENT_CONFIG_SETTING,
  TEXFMT_CONFIG_SETTING,
} from '@texra/shared/settings/texraSettings';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { LATEX_COMMANDS_CHANNEL as CHANNEL } from '../latexLogging';

/** A formatter the setting can select. */
type LatexFormatterId = Exclude<
  typeof LATEX_FORMATTER_SETTING.schema.Type,
  'none'
>;

/** Format one file in place, or fail with why the tool did not. */
type FormatFile = (
  filePath: string,
  workspaceRoot: string | undefined,
) => Effect.Effect<
  void,
  ToolRunFailed | ToolMissing | PlatformError.PlatformError,
  FileSystem.FileSystem | ChildProcessSpawner
>;

interface LatexFormatterDefinition {
  /** The row holding this formatter's optional config-file path. */
  configFile: SettingRow<string>;
  /** The runner over the config-file path the row holds (empty for none). */
  runner(configPath: string): FormatFile;
}

export interface LatexFormatter {
  /** The setting value that selected it. */
  readonly id: LatexFormatterId;
  readonly configPath: string;
  /** Format a file, `workspaceRoot` being the cwd the tool runs in and the
   *  root a relative `filePath` resolves against: the caller's own session
   *  root, held as data. */
  readonly run: FormatFile;
}

// Keyed by every selectable formatter, so the setting's validated value
// always names one.
const LATEX_FORMATTERS: Record<LatexFormatterId, LatexFormatterDefinition> = {
  'tex-fmt': {
    configFile: TEXFMT_CONFIG_SETTING,
    runner: (configPath) =>
      Effect.fn('latex.runTexFmt')(function* (
        filePath: string,
        workspaceRoot: string | undefined,
      ) {
        yield* runTool(
          'tex-fmt',
          [...(configPath ? ['--config', configPath] : ['--nowrap']), filePath],
          { cwd: workspaceRoot },
        );
        yield* Effect.logInfo(`Formatted ${filePath}`);
      }, withLogChannel(CHANNEL)),
  },
  latexindent: {
    configFile: LATEXINDENT_CONFIG_SETTING,
    runner: (configPath) =>
      Effect.fn('latex.runLatexIndent')(
        function* (filePath: string, workspaceRoot: string | undefined) {
          const absolutePath =
            path.isAbsolute(filePath) || !workspaceRoot
              ? filePath
              : path.join(workspaceRoot, filePath);
          const fs = yield* FileSystem.FileSystem;
          const artifacts = yield* fs.makeTempDirectoryScoped({
            prefix: 'texra-latexindent-',
          });
          // latexindent's -c takes a directory with a trailing forward slash
          // and writes both its backups and its log there.
          yield* runTool(
            'latexindent',
            [
              '-w',
              '-s',
              `-c=${artifacts}/`,
              ...(configPath ? [`-l=${configPath}`] : []),
              absolutePath,
            ],
            { cwd: workspaceRoot },
          );
          yield* Effect.logInfo(`Indented ${absolutePath}`);
        },
        Effect.scoped,
        withLogChannel(CHANNEL),
      ),
  },
};

/**
 * Resolve the configured LaTeX formatter, or null when formatting is
 * disabled. An unset setting reads as latexindent (the row's default). Sole
 * owner of the formatter → runner + config-file row mapping.
 *
 * `stores` are the settings slots of the workspace the caller is formatting
 * (a session's roots), held as data, so both the formatter choice and its
 * config-file path come from that project rather than from whichever roots
 * the calling context happens to carry.
 */
export const resolveLatexFormatter = Effect.fn('resolveLatexFormatter')(
  function* (stores: SettingsStores) {
    const formatter = yield* Settings.get(stores, LATEX_FORMATTER_SETTING);
    if (formatter === 'none') {
      return null;
    }
    const { configFile, runner } = LATEX_FORMATTERS[formatter];
    const configPath = yield* Settings.get(stores, configFile);
    return {
      id: formatter,
      configPath,
      run: runner(configPath),
    } satisfies LatexFormatter;
  },
);
