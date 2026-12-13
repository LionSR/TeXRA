/**
 * The model a caller names, stored as one string per choice: llm-zoo's
 * selection form `provider/id[@effort][+mode]` (e.g.
 * `anthropic/claude-opus-5-5@high`), which names the model by its provider's
 * own API ID and says how to run it.
 */
import {
  formatModelRef,
  lookup,
  parseModelRef,
  type ModelConfig,
} from 'llm-zoo';

import type { ReasoningRequest } from './reasoningChoice.js';

/** A stored model string resolved against the catalog. */
export interface SelectedModel {
  /** The string as stored. */
  readonly id: string;
  readonly config: ModelConfig;
  /** The effort, thinking and mode the string asks for, if any. */
  readonly request: ReasoningRequest;
}

/** The model and reasoning request a stored model string names, or `undefined` when it names no registered model. */
export function selectModel(id: string): SelectedModel | undefined {
  const selection = parseModelRef(id);
  const config = selection && lookup(selection.ref);
  if (!selection || !config) return undefined;
  const { ref: _ref, ...request } = selection;
  return { id, config, request };
}

/**
 * A model reference with the effort and mode to run it at, written as the
 * stored string {@link selectModel} reads back.
 */
export const formatModelSelection: (
  selection: ReasoningRequest & { readonly ref: string },
) => string = formatModelRef;

/** The registry entry a stored model string names. */
export function modelConfig(id: string): ModelConfig | undefined {
  return selectModel(id)?.config;
}

/**
 * The model reference a stored model string names, without its effort or
 * mode: what availability, enablement and per-model settings are keyed by.
 * A string that names no registered model is returned as written, so it
 * still matches a row stored under it.
 */
export function modelRefOf(id: string): string {
  return selectModel(id)?.config.ref ?? id;
}
