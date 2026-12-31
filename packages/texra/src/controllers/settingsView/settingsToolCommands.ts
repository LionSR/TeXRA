/**
 * The Plugins and LaTeX pages of the settings body: the plugin rows
 * (`./pluginRows`), TeXRA's plugin switches and their terminal commands, the
 * LaTeX toolchain status with its install commands, and the host editor's
 * extensions and recommended settings where the host has an editor.
 */
import {
  Cause,
  Effect,
  Predicate,
  Record,
  Stream,
  Struct,
  SubscriptionRef,
} from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import { ToolAvailability } from '@texra-ai/worldline/host';
import { CommandDirs } from '@texra-ai/worldline/node';
import { logFailure, ToolCatalog } from '@texra-ai/worldline/plugins';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import {
  EditorIntegration,
  type EditorIntegrationShape,
} from '@texra/hosts/editorIntegration';
import {
  HOMEBREW_INSTALL_COMMAND,
  installAdvice,
  LATEX_DEPENDENCIES,
  LATEX_RECOMMENDED_SETTINGS,
  LATEX_WORKSHOP_EXT_ID,
  SCOOP_INSTALL_COMMAND,
  unmetNeeds,
} from '@texra/shared/constants/latexToolchain';
import { OsPlatformSchema, osPlatformOf } from '@texra/shared/osPlatform';
import {
  DEFAULT_LATEX_SETTINGS_STATUS,
  type LatexSettingsStatus,
} from '@texra/shared/settingsView/settingsViewMessages';
import {
  platformManagerInstalled,
  toolReport,
} from '@texra/utils/system/toolChecks';
import {
  buildPluginRows,
  detectedAgentClis,
  toolTerminalCommand,
  type PluginPageRoots,
} from '@texra/controllers/settingsView/pluginRows';

import {
  SETTINGS_LOG_CHANNEL,
  SettingsRequestFailed,
  type SettingsHostBindings,
  type SettingsPage,
  type SettingsPresentation,
  type SettingsProcedures,
} from './settingsHostBindings';

const ALLOWED_INSTALL_COMMANDS: ReadonlySet<string> = new Set([
  HOMEBREW_INSTALL_COMMAND,
  SCOOP_INSTALL_COMMAND,
  ...Object.values(LATEX_DEPENDENCIES).flatMap(({ label, installs }) =>
    OsPlatformSchema.literals.flatMap((platform) => {
      const { command } = installAdvice(label, installs, platform);
      return command ? [command] : [];
    }),
  ),
]);

/** Whether `command` is one of the structured install commands the LaTeX
 *  page offers; no other string from the webview reaches a terminal. */
export function isAllowedLatexInstallCommand(command: string): boolean {
  return ALLOWED_INSTALL_COMMANDS.has(command);
}

/**
 * The LaTeX page's status: the tool probes, and the side of the host's
 * editor where it has one.
 */
function detectLatexSettingsStatus(
  host: EditorIntegrationShape | undefined,
): Effect.Effect<LatexSettingsStatus, never, ChildProcessSpawner> {
  const platform = osPlatformOf(process.platform);
  return Effect.gen(function* () {
    const editor = host && {
      latexWorkshopInstalled: host.installed(LATEX_WORKSHOP_EXT_ID),
      recommended: host.recommendedSettings(),
    };
    // Only the tools the page's dependencies need.
    const report = yield* toolReport(
      Object.values(LATEX_DEPENDENCIES).flatMap(({ needs }) => needs.flat()),
    );
    const tools = new Map(report.map((tool) => [tool.name, tool]));
    return {
      editor: editor ?? null,
      dependencies: Record.map(LATEX_DEPENDENCIES, ({ needs }) => ({
        installed: unmetNeeds(needs, report).length === 0,
        paths: needs
          .flat()
          .map((tool) => tools.get(tool)?.path)
          .filter(Predicate.isNotNullish),
      })),
      platform,
      platformManagerInstalled: platformManagerInstalled(
        (yield* CommandDirs)(),
      ),
    } satisfies LatexSettingsStatus;
  }).pipe(
    // Every tool then reports as not installed, so the failure must not be
    // indistinguishable from a machine with no TeX: it is logged. An
    // interrupted detection is not a detection failure, so it propagates
    // instead of painting the view with an all-missing status.
    Effect.catchCause((cause) => {
      if (Cause.hasInterrupts(cause)) return Effect.failCause(cause);
      return logFailure(
        SETTINGS_LOG_CHANNEL,
        `LaTeX tooling detection failed: ${toErrorMessage(cause)}`,
      )(cause).pipe(
        Effect.as({
          ...DEFAULT_LATEX_SETTINGS_STATUS,
          platform,
        } satisfies LatexSettingsStatus),
      );
    }),
  );
}

/** The Plugins and LaTeX pages: their procedures, their pages, and the follower
 *  of the tool availability the Plugins page reads. */
export function settingsToolCommands(ports: {
  readonly roots: PluginPageRoots;
  readonly bindings: SettingsHostBindings;
  readonly present: SettingsPresentation;
}) {
  const { bindings, roots } = ports;
  const { changed, notice, reported, run } = ports.present;
  // The page shows no editor control on a host without one.
  const requireEditor = Effect.flatMap(EditorIntegration, (editor) =>
    editor
      ? Effect.succeed(editor)
      : Effect.fail(
          new SettingsRequestFailed({
            message: 'No code editor is available here.',
          }),
        ),
  );
  /** Probe this workspace's tools again; the rows follow what it finds. */
  const refresh = Effect.flatMap(ToolAvailability, (availability) =>
    availability.refresh(roots.workspace),
  );

  // Results no probe has produced yet are probed now, never coerced to
  // `[]`, which would render "zero external tools"; the held ones are what a
  // toggle repaints from at once. The view shows a spinner until data
  // arrives, so a failed build still sends an empty page to end it.
  const probeResults = Effect.gen(function* () {
    const availability = yield* ToolAvailability;
    const held = yield* SubscriptionRef.get(availability.results);
    return held.get(roots.workspace) ?? (yield* refresh);
  });

  const pages: readonly SettingsPage[] = [
    {
      follows: ['plugins'],
      build: Effect.gen(function* () {
        return yield* buildPluginRows(roots, yield* probeResults);
      }).pipe(
        Effect.catch((error) =>
          logFailure(
            SETTINGS_LOG_CHANNEL,
            'The plugin rows could not be built; showing the page empty.',
          )(error).pipe(
            Effect.as({
              rows: [],
              mcpWarnings: [
                `The plugin list could not be read: ${error.message}`,
              ],
            }),
          ),
        ),
        Effect.map((plugins) => ({ plugins })),
      ),
    },
    {
      follows: ['plugins'],
      build: probeResults.pipe(
        Effect.flatMap(detectedAgentClis),
        Effect.map((cliAgents) => ({ cliAgents })),
      ),
    },
    {
      follows: ['latex'],
      build: EditorIntegration.pipe(
        Effect.flatMap(detectLatexSettingsStatus),
        Effect.map((latex) => ({ latex })),
      ),
    },
  ];

  /**
   * The rows' input changes whenever this workspace's results change,
   * whoever probed: a session opening or the Re-check button. It changes too with the plugin
   * switches, whoever wrote them. Runs until interrupted.
   *
   * The surface holds its workspace's results for as long as it follows
   * them. Results are kept only while something holds their root, and a
   * page that found none probes once: with no session open here and no
   * hold, that probe's result was dropped as the probe returned, the
   * follower had seen it and rebuilt the page, and the page, finding none
   * again, probed again, without end.
   */
  const followToolAvailability = Effect.flatMap(
    Effect.all([ToolAvailability, ToolCatalog]),
    ([availability, catalog]) =>
      Effect.scoped(
        Effect.andThen(
          availability.hold(roots.workspace),
          SubscriptionRef.changes(availability.results).pipe(
            Stream.map((held) => held.get(roots.workspace)),
            Stream.changes,
            Stream.filter(Predicate.isNotUndefined),
            Stream.merge(catalog.enabled),
            Stream.runForEach(() => changed('plugins')),
          ),
        ),
      ),
  );

  const procedures = {
    toggleTool: ({ toolId, enabled }) =>
      run(
        Effect.flatMap(ToolCatalog, (catalog) =>
          catalog.setEnabled(toolId, enabled),
        ),
      ),
    // The command is looked up from the plugin's card, never taken from
    // the webview.
    runToolCommand: ({ toolId, kind }) =>
      run(
        Effect.flatMap(toolTerminalCommand(toolId, kind), ({ name, command }) =>
          bindings.runInTerminal(name, command),
        ),
      ),
    runInstallCommand: ({ installCommand }) =>
      run(
        isAllowedLatexInstallCommand(installCommand)
          ? bindings.runInTerminal('TeXRA Install', installCommand)
          : Effect.fail(
              new SettingsRequestFailed({
                message: `Rejected unknown install command: ${installCommand}`,
              }),
            ),
      ),
    // The rows follow the results the re-probe publishes.
    recheckToolStatus: () => run(refresh),
    // The LaTeX page reads which extensions are installed; no plugin probe
    // or row does, so only that page is rebuilt, once the install has
    // waited for the editor to register the extension.
    installExtension: ({ extensionId }) =>
      run(
        reported(
          `Could not install extension "${extensionId}"`,
          Effect.gen(function* () {
            const registered = yield* (yield* requireEditor).install(
              extensionId,
            );
            yield* notice(
              registered
                ? `Extension "${extensionId}" installed`
                : `Extension "${extensionId}" install requested; reload the window if it does not appear`,
            );
            yield* changed('latex');
          }),
        ),
      ),
    applyLatexSettings: ({ field, reset }) =>
      run(
        reported(
          'Could not update LaTeX settings',
          Effect.gen(function* () {
            const editor = yield* requireEditor;
            yield* editor.applyRecommended(field, reset);
            yield* changed('latex');
            // The write is to the user's settings, which a value the
            // workspace sets itself overrides.
            const held = editor.recommendedSettings();
            const overridden = (
              field ? [field] : Struct.keys(LATEX_RECOMMENDED_SETTINGS)
            ).filter((written) => held[written] === reset);
            if (overridden.length > 0) {
              const keys = overridden.map(
                (written) => LATEX_RECOMMENDED_SETTINGS[written].key,
              );
              yield* notice(
                `Your user settings were changed, but this workspace's own settings still decide ${keys.join(' and ')}`,
              );
              return;
            }
            const verb = reset ? 'reset' : 'applied';
            yield* notice(
              field
                ? `LaTeX setting ${verb}`
                : `All recommended LaTeX settings ${verb}`,
            );
          }),
        ),
      ),
  } satisfies Partial<SettingsProcedures>;

  return { procedures, pages, refresh, followToolAvailability };
}
