/**
 * VS Code as the host's code editor: its extension registry and Marketplace
 * install, and the LaTeX settings TeXRA recommends in it. The composition
 * root passes it to the process layer (the setup tools) and to the settings
 * view.
 */
import {
  Effect,
  Option,
  Predicate,
  Record as EffectRecord,
  Schedule,
  Struct,
} from 'effect';
import * as vscode from 'vscode';

import { executeVscodeCommand } from '@frontend/system/commandUtils';
import { fromHost } from '@texra/controllers/session/hostCallFailure';
import type { EditorIntegrationShape } from '@texra/hosts/editorIntegration';
import {
  LATEX_RECOMMENDED_SETTINGS,
  type LatexRecommendedSetting,
  type LatexRecommendedSettingField,
} from '@texra/shared/constants/latexToolchain';

/**
 * Whether a recommended setting is explicitly set to its recommended value.
 * An object setting counts as set when it contains every recommended entry;
 * the user's other keys are irrelevant.
 */
function isRecommendedValueSet(field: LatexRecommendedSettingField): boolean {
  const setting = LATEX_RECOMMENDED_SETTINGS[field];
  const inspection = vscode.workspace.getConfiguration().inspect(setting.key);
  const explicitlySet =
    inspection?.globalValue !== undefined ||
    inspection?.workspaceValue !== undefined ||
    inspection?.workspaceFolderValue !== undefined;
  if (!explicitlySet) return false;

  const current = vscode.workspace.getConfiguration().get(setting.key);
  if (setting.kind === 'scalar') {
    return current === setting.value;
  }

  if (!Predicate.isObjectOrArray(current)) return false;
  const currentEntries = new Map<string, unknown>(Object.entries(current));
  return Object.entries(setting.value).every(
    ([key, value]) => currentEntries.get(key) === value,
  );
}

/**
 * The value to write for one recommended setting. Object settings merge into
 * (and, on reset, unmerge out of) the user's existing global value so their
 * unrelated keys survive both directions.
 */
function resolveUpdateValue(
  setting: LatexRecommendedSetting,
  reset: boolean,
): unknown {
  if (setting.kind === 'scalar') {
    return reset ? undefined : setting.value;
  }

  const globalValue = vscode.workspace
    .getConfiguration()
    .inspect<Record<string, unknown>>(setting.key)?.globalValue;
  const remaining = Predicate.isObjectOrArray(globalValue)
    ? { ...globalValue }
    : {};

  if (reset) {
    for (const recommendedKey of Object.keys(setting.value)) {
      delete remaining[recommendedKey];
    }
    return EffectRecord.isEmptyRecord(remaining) ? undefined : remaining;
  }

  return { ...remaining, ...setting.value };
}

/**
 * Whether the workspace's own value keeps a setting from what was just
 * written to the user's settings. VS Code merges an object setting across
 * the two, so there only the recommended entries count; any workspace value
 * of a scalar outlasts a reset.
 */
function workspaceDecides(
  field: LatexRecommendedSettingField,
  reset: boolean,
): boolean {
  const { key, kind } = LATEX_RECOMMENDED_SETTINGS[field];
  if (!reset || kind === 'object')
    return isRecommendedValueSet(field) === reset;
  const inspection = vscode.workspace.getConfiguration().inspect(key);
  return (
    inspection?.workspaceValue !== undefined ||
    inspection?.workspaceFolderValue !== undefined
  );
}

const installed = (extensionId: string): boolean =>
  vscode.extensions.getExtension(extensionId) !== undefined;

export const vscodeEditorIntegration: EditorIntegrationShape = {
  installed,
  // VS Code registers a new extension asynchronously after the install
  // command resolves, so the registry is polled for it.
  install: (extensionId) =>
    executeVscodeCommand(
      'workbench.extensions.installExtension',
      extensionId,
    ).pipe(
      Effect.andThen(
        Effect.sync(() => installed(extensionId)).pipe(
          Effect.repeat({
            schedule: Schedule.spaced('100 millis'),
            until: (registered) => registered,
          }),
          Effect.timeoutOption('3 seconds'),
        ),
      ),
      Effect.map(Option.getOrElse(() => false)),
    ),
  recommendedSettings: () => ({
    outDir: isRecommendedValueSet('outDir'),
    autoRevealExclude: isRecommendedValueSet('autoRevealExclude'),
  }),
  applyRecommended: Effect.fnUntraced(function* (field, reset) {
    const written = field ? [field] : Struct.keys(LATEX_RECOMMENDED_SETTINGS);
    // Each setting is a distinct key, so the updates run at once.
    yield* Effect.forEach(
      written,
      (name) => {
        const setting = LATEX_RECOMMENDED_SETTINGS[name];
        return fromHost('configuration.update', () =>
          vscode.workspace
            .getConfiguration()
            .update(
              setting.key,
              resolveUpdateValue(setting, reset),
              vscode.ConfigurationTarget.Global,
            ),
        );
      },
      { concurrency: 'unbounded', discard: true },
    );
    return written
      .filter((name) => workspaceDecides(name, reset))
      .map((name) => LATEX_RECOMMENDED_SETTINGS[name].key);
  }),
};
