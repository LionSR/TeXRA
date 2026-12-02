// Third-party imports
import { it } from '@effect/vitest';
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient';
import * as Reactivity from 'effect/reactivity/Reactivity';
import { Effect, Result, Schema } from 'effect';
import { expect } from 'vitest';

// Local imports - store boundary
import { factName, RunIdSchema } from '@texra-ai/worldline/schemas';
import {
  decodeRow,
  encodeDraft,
  EVENT_COLUMNS,
  EVENT_FROM,
} from '@controllers/session/rowCodec';
import { rowReader } from '@controllers/session/rowReader';
import { PROJECT_SCHEMA } from '@controllers/session/storeSchema';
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

/** A fact row's stored payload. */
const fact = (plugin: string, kind: string, version: unknown) =>
  JSON.stringify({ plugin, kind, version, value: 2 });

// Failure modes: the first strict read misses a run holding an earlier
// build's plugin fact (one below its kind's version, or of a kind its
// plugin retired, its value a blob reference or not), or names another of
// its rows than the first; or it marks a run holding a current fact, a
// newer build's kind of a listed plugin, an unlisted plugin's fact, a
// non-fact row, or a payload it cannot read (malformed JSON, a string
// version), which `decodeRow` judges when a read meets it.
it.effect("finds every run holding an earlier build's plugin fact", () =>
  Effect.gen(function* () {
    const sql = yield* SqliteClient.make({
      filename: ':memory:',
      disableWAL: true,
    });
    for (const statement of PROJECT_SCHEMA.tables) yield* sql.unsafe(statement);
    const blobbed = encodeDraft({
      type: 'plugin.fact',
      aggregateId: RunIdSchema.make('aa0007'),
      plugin: 'example',
      kind: 'count',
      version: 1,
      value: 'x'.repeat(5000),
    }).data;
    expect(blobbed).toContain('"$b"');
    const rows: readonly (readonly [string, string, string])[] = [
      ['aa0001', 'plugin.fact', fact('example', 'count', 1)],
      ['aa0002', 'plugin.fact', fact('example', 'count', 2)],
      ['aa0003', 'plugin.fact', fact('example', 'added', 1)],
      ['aa0004', 'plugin.fact', fact('example', 'gone', 3)],
      [
        'aa0005',
        'plugin.fact',
        '{"plugin":"example","kind":"count","version":1',
      ],
      ['aa0006', 'plugin.fact', fact('example', 'count', '1')],
      ['aa0007', 'plugin.fact', blobbed],
      ['aa0008', 'plugin.fact', fact('other', 'count', 1)],
      ['aa0009', 'run.description', fact('example', 'count', 1)],
      ['aa0001', 'plugin.fact', fact('example', 'gone', 1)],
    ];
    for (const [seq, [runId, type, data]] of rows.entries()) {
      yield* sql.unsafe(
        `INSERT OR IGNORE INTO event_sequence (kind, logical_id, uid, seq)
          VALUES ('run', ?, ?, 1)`,
        [runId, runId],
      );
      yield* sql.unsafe(
        `INSERT INTO event (aggregate, seq, type, version, at, data)
          VALUES ((SELECT id FROM event_sequence WHERE logical_id = ?),
            ?, ?, 1, 0, ?)`,
        [runId, seq + 1, type, data],
      );
    }
    const reader = rowReader(
      {
        exec: (statement, params) => sql.unsafe(statement, params),
        path: 'store',
      },
      {
        [factName({ plugin: 'example', kind: 'count' })]: {
          plugin: 'example',
          kind: 'count',
          version: 2,
          schema: Schema.Int,
          fork: 'drop',
        },
        [factName({ plugin: 'example', kind: 'total' })]: {
          plugin: 'example',
          kind: 'total',
          version: 1,
          schema: Schema.Int,
          fork: 'drop',
        },
        [factName({ plugin: 'example', kind: 'gone' })]: 'retired',
      },
    );
    const damaged = yield* reader.damaged;
    expect(damaged.toSorted((a, b) => a.runId.localeCompare(b.runId))).toEqual(
      ['aa0001', 'aa0004', 'aa0007'].map((runId) => ({
        runId,
        reason: 'earlierBuild',
      })),
    );
    for (const [runId, commit, type] of [
      ['aa0001', 1, 'plugin.fact/example/count'],
      ['aa0004', 4, 'plugin.fact/example/gone'],
    ] as const) {
      const refusal = yield* Effect.flip(
        reader.read(
          yield* sql.unsafe<Record<string, unknown>>(
            `SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM} WHERE s.logical_id = ?`,
            [runId],
          ),
          true,
        ),
      );
      expect(refusal).toMatchObject({
        _tag: 'DatabaseRowEarlier',
        commit,
        type,
      });
    }
  }).pipe(Effect.provide(Reactivity.layer)),
);
