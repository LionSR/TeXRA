import { Effect } from 'effect';

import type { CredentialStore } from '../../src/providers/credentials.js';

/** A credential store over `secrets`. */
export const mapStore = (secrets: Map<string, string>): CredentialStore => ({
  get: (key) => Effect.sync(() => secrets.get(key)),
  set: (key, value) =>
    Effect.sync(() => {
      secrets.set(key, value);
    }),
  delete: (key) =>
    Effect.sync(() => {
      secrets.delete(key);
    }),
  listStoredKeys: () => Effect.sync(() => [...secrets.keys()]),
});
