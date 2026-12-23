/**
 * The model a caller names, stored as one string per choice: llm-zoo's
 * selection form `provider/id[@effort][+mode]` (e.g.
 * `anthropic/claude-opus-5-6@high`), which names the model by its provider's
 * own API ID and says how to run it.
 */
import { parseModelRef, type ModelConfig } from 'llm-zoo';

import { MODEL_CONFIGS } from './catalog.js';
import type { ReasoningRequest } from './reasoningChoice.js';

/** A stored model string resolved against the catalog. */
export interface SelectedModel {
  /** The string as stored. */
  readonly id: string;
  readonly config: ModelConfig;
  /** The effort, thinking and mode the string asks for, if any. */
  readonly request: ReasoningRequest;
}

/** The model and reasoning request a stored model string names, or `undefined` when it names no model this package can call. */
export function selectModel(id: string): SelectedModel | undefined {
  const selection = parseModelRef(id);
  if (!selection) return undefined;
  const { ref, ...request } = selection;
  const config = Object.hasOwn(MODEL_CONFIGS, ref)
    ? MODEL_CONFIGS[ref]
    : undefined;
  if (!config) return undefined;
  return { id, config, request };
}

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
