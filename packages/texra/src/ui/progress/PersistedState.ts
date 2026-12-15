import { Predicate, Result, Schema } from 'effect';

import { formatIssuesForDiagnostics } from '@texra-ai/worldline/schemas';

/** A renderer's synchronous key-value store; `undefined` removes a key. */
export interface KeyValueStore {
  /** The stored value, unvalidated; `undefined` when the key is unset. */
  get(key: string): unknown;
  update(key: string, value: unknown): void;
}

/**
 * Create a {@link KeyValueStore} over webview host state. All keys share a
 * single state object, cached in memory to avoid repeated getState() calls on
 * rapid updates.
 *
 * @example
 * import { hostBridge } from '@texra/shared/hostBridge';
 * const storage = createWebviewStorage(hostBridge);
 */
export function createWebviewStorage(hostBridge: {
  getState(): unknown;
  setState(state: unknown): void;
}): KeyValueStore {
  // Cache full state - read once, update in memory
  const stored = hostBridge.getState();
  if (stored != null && !Predicate.isObject(stored)) {
    console.warn('[PersistedState] Host state is not an object, resetting.', {
      storedType: describeStored(stored),
    });
  }
  const cache: Record<string, unknown> = Predicate.isObject(stored)
    ? stored
    : {};

  return {
    get(key) {
      return cache[key];
    },
    update(key, value) {
      if (value === undefined) {
        delete cache[key];
      } else {
        cache[key] = value;
      }
      hostBridge.setState(cache);
    },
  };
}

/** Load a renderer's saved state once. The caller owns it from then on.
 *  Each schema decodes an empty object to a complete initial value. */
export function readState<T extends Record<string, unknown>>(
  storage: KeyValueStore,
  key: string,
  schema: Schema.Codec<T, unknown>,
): T {
  const stored = storage.get(key);
  if (stored === undefined) return Schema.decodeUnknownSync(schema)({});
  const result = Schema.decodeUnknownResult(schema)(stored);
  if (Result.isSuccess(result)) return result.success;
  console.warn(`[PersistedState] Invalid stored data for ${key}, resetting.`, {
    storedType: describeStored(stored),
    issues: summarizeIssues(result.failure),
  });
  const defaults = Schema.decodeUnknownSync(schema)({});
  storage.update(key, defaults);
  return defaults;
}

/**
 * Produce a compact, log-safe description of a stored value. Tiny fingerprint
 * so we can tell "undefined" from "object with these keys" from "string of
 * length N" without dumping user data into the console.
 */
function describeStored(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'undefined';
  if (Array.isArray(value)) return `array(len=${value.length})`;
  if (typeof value === 'object') {
    const keys = Object.keys(value);
    const preview = keys.slice(0, 6).join(',');
    const suffix = keys.length > 6 ? `,+${keys.length - 6}` : '';
    return `object{${preview}${suffix}}`;
  }
  if (typeof value === 'string') return `string(len=${value.length})`;
  return typeof value;
}

/** First few schema issues, trimmed so the console stays readable. */
function summarizeIssues(error: Schema.SchemaError): Record<string, unknown>[] {
  return formatIssuesForDiagnostics(error)
    .slice(0, 5)
    .map(({ path, message }) => ({ path: path || '(root)', message }));
}
