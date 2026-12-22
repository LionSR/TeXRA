/**
 * CLI projection of the enabled-models catalog. The selection itself
 * (`MODEL_SELECTION_KEY.key`) is owned by the harness —
 * `getEnabledModels` reads it, `setModelEnabled` writes it and enforces the
 * "at least one enabled" and "never enable a model the catalog lacks" invariants for
 * every host, and the app's `enableableModelRows` is the catalog every host
 * lists. This module only resolves CLI argument spellings and orders the
 * rows `texra models enabled` and the model list of `/config` print.
 *
 * The global state store arrives from the caller (the CLI composition root's
 * own `CliPlatformServices`, or the `AppState` service), so the read and the
 * write that follows it hit the same store.
 */
import { Effect } from 'effect';

import { modelRefOf } from '@texra-ai/llm';
import { setModelEnabled } from '@texra-ai/worldline/host';
import type {
  SettingsStores,
  StateReadFailed,
  StateWriteFailed,
} from '@texra-ai/worldline/plugins';
import { enableableModelRows } from '@texra/controllers/settingsView/modelSelection';

import {
  resolveKnownCliModelId,
  unknownCliModelMessage,
} from '../platform/cliConfig';
import { type CliUsageError, failUsage } from '../platform/cliContext';

/**
 * The app's enable/disable catalog ({@link enableableModelRows}) in the
 * order a flat terminal list reads best: the enabled models first, then by
 * label. `enabled` is the selection in stored order, from the same read.
 */
export const listCliEnabledModelCatalog = Effect.fn(
  'listCliEnabledModelCatalog',
)(function* (stores: Pick<SettingsStores, 'config' | 'globalState'>) {
  const { enabled, rows } = yield* enableableModelRows(stores);
  return {
    enabled,
    rows: rows.toSorted(
      (a, b) =>
        Number(b.enabled) - Number(a.enabled) || a.label.localeCompare(b.label),
    ),
  };
});

/**
 * Enable or disable one model from a CLI argument, resolving common spellings
 * (`grok-4.7` → `xai/grok-4.7`) before handing the id to the shared writer.
 *
 * One program: the caller runs it on the process runtime, so this rejection and
 * the writer's own invariant rejections land in the same channel — an unknown
 * id as a `CliUsageError`, the writer's as its own typed rejections — and
 * both stay inside the program rather than at the call site.
 */
export function setCliModelEnabled(
  stores: Pick<SettingsStores, 'config' | 'globalState'>,
  modelInput: string,
  enabled: boolean,
): Effect.Effect<
  {
    readonly model: string;
    readonly enabled: boolean;
    readonly list: readonly string[];
  },
  CliUsageError | StateWriteFailed | StateReadFailed
> {
  return Effect.gen(function* () {
    // Enablement belongs to the model, not to an effort or mode suffix.
    const resolved = resolveKnownCliModelId(modelInput);
    const model = resolved && modelRefOf(resolved);
    if (!model) return yield* failUsage(unknownCliModelMessage(modelInput));
    const list = yield* setModelEnabled({ model, enabled, stores });
    return { model, enabled: list.includes(model), list };
  });
}
