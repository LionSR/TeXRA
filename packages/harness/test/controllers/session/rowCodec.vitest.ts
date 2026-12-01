import { Result, Schema } from 'effect';
import { expect, it } from 'vitest';

import { factName, RunIdSchema } from '@texra-ai/worldline/schemas';
import { decodeRow, encodeDraft } from '@controllers/session/rowCodec';
import { ROW_KINDS } from '@shared/schemas';
import type { FactKinds } from '@tools/plugins';

/** A stored `example/<kind>` fact of `version`, read over `factKinds`. */
const read = (
  factKinds: FactKinds,
  version: number,
  value: number,
  kind = 'count',
) =>
  decodeRow(
    {
      ...encodeDraft(
        {
          type: 'plugin.fact',
          aggregateId: RunIdSchema.make('aa0001'),
          plugin: 'example',
          kind,
          version,
          value,
        },
        [],
      ),
      commit: 1,
      kind: 'run',
      logicalId: 'aa0001',
      seq: 1,
      at: 0,
    },
    factKinds,
    new Map(),
  );

// Failure modes: a fact at a lower or a higher version than its kind's is
// read as the kind's, or one at the kind's version is refused.
it("reads a fact at its kind's version and refuses any other", () => {
  const factKinds: FactKinds = {
    [factName({ plugin: 'example', kind: 'count' })]: {
      plugin: 'example',
      kind: 'count',
      version: 4,
      schema: Schema.Int,
      fork: 'drop',
    },
  };
  expect(Result.getOrThrow(read(factKinds, 4, 24))).toMatchObject({
    version: 4,
    value: 24,
  });
  for (const [version, tag] of [
    [3, 'DatabaseRowEarlier'],
    [5, 'DatabaseStoreNewer'],
  ] as const) {
    const result = read(factKinds, version, 2);
    expect(Result.isFailure(result)).toBe(true);
    if (Result.isFailure(result)) expect(result.failure._tag).toBe(tag);
  }
});

// Failure modes: a fact whose plugin is absent is dropped from the read, or
// read as interpreted (checked, or with no reason it is not).
it('reads a fact of an absent plugin as written, saying why', () => {
  expect(Result.getOrThrow(read({}, 3, 7))).toMatchObject({
    type: 'plugin.fact',
    plugin: 'example',
    kind: 'count',
    version: 3,
    value: 7,
    unavailable: expect.stringContaining('Plugin "example" is unavailable'),
  });
});

// Failure modes: a kind a newer build added to a listed plugin reads as an
// earlier build's (its run then cannot open) instead of unavailable, or a
// kind the plugin retired reads unavailable instead of as an earlier build's.
it('reads a kind its plugin lacks as unavailable, and one it retired as earlier', () => {
  const factKinds: FactKinds = {
    [factName({ plugin: 'example', kind: 'total' })]: {
      plugin: 'example',
      kind: 'total',
      version: 1,
      schema: Schema.Int,
      fork: 'drop',
    },
    [factName({ plugin: 'example', kind: 'count' })]: 'retired',
  };
  expect(Result.getOrThrow(read(factKinds, 1, 7, 'added'))).toMatchObject({
    kind: 'added',
    unavailable: expect.stringContaining('Plugin "example" is unavailable'),
  });
  const retired = read(factKinds, 1, 7);
  expect(Result.isFailure(retired) && retired.failure._tag).toBe(
    'DatabaseRowEarlier',
  );
});

// Failure modes: a `run.config` bound to a backend this build does not serve
// (a provider since removed) fails to decode, which marks its whole run
// damaged, or reads with the name dropped.
it('reads a run.config bound to a backend this build does not have', () => {
  const stored = decodeRow(
    {
      commit: 2,
      kind: 'run',
      logicalId: 'aa0001',
      seq: 2,
      type: 'run.config',
      version: ROW_KINDS['run.config'].version,
      at: 0,
      data: JSON.stringify({
        config: { name: 'chat', instruction: 'hello', model: 'some/model' },
        binding: { backend: 'openrouter', declinedRoutes: [] },
      }),
    },
    {},
    new Map(),
  );
  expect(Result.getOrThrow(stored)).toMatchObject({
    type: 'run.config',
    binding: { backend: 'openrouter', declinedRoutes: [] },
  });
});
