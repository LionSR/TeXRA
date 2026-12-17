/**
 * The session graph's durable boundary: replay framing and the live-owner
 * waiting rule.
 *
 * Framing: the log a graph is built over is history under the event log's
 * anchor. The view publishes nothing before the replay marker, so the first
 * state a mounting reader sees already holds the listing, the aggregate
 * history, and the local snapshot; the tail then publishes every commit in
 * order. The waiting rule: a pending request on a run a launch here holds
 * reads as `waiting`; the same log with no launch reads as `interrupted`.
 */
// Node imports
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Third-party imports
import { it } from '@effect/vitest';
import { build } from 'esbuild';
import {
  HashMap,
  Cause,
  Clock,
  Deferred,
  Effect,
  Exit,
  Fiber,
  type FileSystem,
  Layer,
  PlatformError,
  Result,
  Scheduler,
  Schema,
  Stream,
} from 'effect';

import { afterAll, assert, beforeAll, describe, expect, vi } from 'vitest';

import {
  runViewOf,
  type RunId,
  RunIdSchema,
  type SessionRow,
  type SessionRowDraft,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import { sessionEventsLayer } from '@agent/runtime/sessionEventsLayer';
import { WORKSPACE_STORAGE_LAYOUT } from '@common/storage/storageLayout';
import { SessionWorkspace } from '@controllers/session/sessionWorkspace';
import { sessionViewLayer } from '@controllers/session/sessionViewLayer';
import { deletionCollector } from '@controllers/session/deletionCleanup';
import {
  databaseLayer,
  STORE_HELD_MESSAGE,
} from '@controllers/session/databaseLayer';
import { runStateAppend, SessionViewAccess } from '@shared/session/runHistory';
import { SessionRowSchema } from '@shared/schemas';
import { Database } from '@shared/session/database';
import { SessionEvents, type Append } from '@shared/session/sessionEvents';
import { ToolRegistry, toolTable } from '@tools/toolTable';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { createFakeWorkspaceRoots } from '@test/support/FakePlatform';
import { runStart } from '@test/support/sessionRows';
import { readStoreSnapshot } from '@test/support/storeFaults';
import { storePluginsLayer } from '@test/support/texraApp';
import { REPO_ROOT } from '@test/support/repoRoot';

/** A second OS process's writer: this build's `Database` over the store at
 *  `storage`, creating `run`. */
const STORE_WRITER = `
import { Effect, Layer } from 'effect';
import { databaseLayer } from '@controllers/session/databaseLayer';
import { SessionWorkspace } from '@controllers/session/sessionWorkspace';
import { AppNamespace } from '@utils/system/appNamespace';
import { nodePlatformServices } from '@platform/defaults/nodeServices';
import { Database } from '@shared/session/database';
import { ToolRegistry, toolTable } from '@tools/toolTable';

const [storage, run] = process.argv.slice(2);
const append = Effect.flatMap(Database, (db) =>
  db.appendAll([{ type: 'run.start', aggregateId: run,
    identity: { kind: 'agent', agent: 'chat' }, takesFollowUps: false,
    parent: null, provenance: null,
    grants: { own: {}, goal: [] }, maxCostUsd: null }]));
await Effect.runPromise(append.pipe(Effect.provide(databaseLayer('persistent').pipe(
  Layer.provide(Layer.succeed(SessionWorkspace)({ storage })),
  Layer.provide(Layer.succeed(ToolRegistry)(toolTable([]))),
  Layer.provide(Layer.succeed(AppNamespace)('texra')),
  Layer.provide(nodePlatformServices)))));
`;

/** {@link STORE_WRITER}, bundled into `dir` for `node` to run. */
async function bundleStoreWriter(dir: string): Promise<string> {
  const outfile = join(dir, 'store-writer.mjs');
  await build({
    stdin: {
      contents: STORE_WRITER,
      resolveDir: join(REPO_ROOT, 'src'),
      sourcefile: 'store-writer.ts',
      loader: 'ts',
    },
    bundle: true,
    format: 'esm',
    platform: 'node',
    outfile,
    // A bundled CommonJS dependency's `require` of a Node built-in.
    banner: {
      js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
    },
    logLevel: 'silent',
    tsconfig: join(REPO_ROOT, 'tsconfig.json'),
    nodePaths: [join(REPO_ROOT, 'node_modules')],
  });
  return outfile;
}

/** The run every case here is about; one id, the key of its one aggregate. */
const RUN = Schema.decodeUnknownSync(RunIdSchema)('ab12cd');
const OLDER = Schema.decodeUnknownSync(RunIdSchema)('ab12ce');
const NEWER = Schema.decodeUnknownSync(RunIdSchema)('ef56ab');
const CHILD = Schema.decodeUnknownSync(RunIdSchema)('ab12cf');

/** Wait on the session view until it holds a view `ready` accepts: the ref
 *  replays its current value on subscribe, so a view already there ends the
 *  wait at once and a later one ends it when the view publishes it. */
const viewReaches = (
  view: Stream.Stream<SessionView>,
  ready: (view: SessionView) => boolean,
) => view.pipe(Stream.takeUntil(ready), Stream.runDrain);

/** Every row type: `reads.rows` reads only the types it is given. */
const ROW_TYPES = SessionRowSchema.members.map(
  (schema) => schema.fields.type.literal,
);

/** Every row of the aggregates `ids`, in commit order. */
const rowsOf = (
  db: Database['Service'],
  ...ids: readonly SessionRow['aggregateId'][]
) =>
  Effect.forEach(ids, (id) => db.reads.rows(id, ROW_TYPES)).pipe(
    Effect.map((rows) => rows.flat().toSorted((x, y) => x.commit - y.commit)),
  );

const runStartRow = runStart(RUN);

/** The loop waiting for input: the phase the session view reads. */
const waiting: SessionRowDraft = {
  type: 'run.position',
  aggregateId: RUN,
  payload: { at: 'waiting', turn: 0 },
};

/** The loop's next turn begun: the run reads as running. */
const begun: SessionRowDraft = {
  type: 'run.position',
  aggregateId: RUN,
  payload: { at: 'turn.begin', turn: 1 },
};

/** The graph under test, as `sessionLayer` composes it without the runtime
 *  bits: the log seeded with `history` before the event log reads its
 *  anchor, the event log, the session view, and the three local sources. */
const graph = (
  history: readonly SessionRowDraft[],
  store: Layer.Layer<
    Database,
    never,
    SessionWorkspace | FileSystem.FileSystem
  > = databaseLayer('ephemeral').pipe(
    Layer.orDie,
    Layer.provide(storePluginsLayer),
    Layer.provide(nodePlatformLayer),
  ),
) => {
  const roots = createFakeWorkspaceRoots({ storagePath: '/workspace/framing' });
  const seeded = Layer.effectDiscard(
    Effect.gen(function* () {
      const log = yield* Database;
      yield* log.appendAll(history).pipe(Effect.orDie);
    }),
  );
  return sessionViewLayer.pipe(
    Layer.provideMerge(
      sessionEventsLayer.pipe(
        Layer.provideMerge(seeded.pipe(Layer.provideMerge(store))),
      ),
    ),
    Layer.provide(Layer.succeed(SessionWorkspace)(roots)),
    Layer.provide(nodePlatformLayer),
  );
};

// The native CI coordinator may use a different CPU architecture from its worker.
beforeAll(() => {
  if (process.env.NATIVE_TARGET) {
    expect(`${process.platform}-${process.arch}`).toBe(
      process.env.NATIVE_TARGET.split('-').slice(0, 2).join('-'),
    );
  }
  if (process.env.TEXRA_TEST_NODE) {
    expect(realpathSync(process.execPath)).toBe(
      realpathSync(process.env.TEXRA_TEST_NODE),
    );
  }
});

describe('session events and view', () => {
  it.effect('shows complete history before the live updates', () =>
    Effect.gen(function* () {
      const events = yield* SessionEvents;
      const { reader: view } = yield* SessionViewAccess;
      const states = yield* Effect.forkScoped(
        view.changes.pipe(
          Stream.filterMap((level) => {
            const run = runViewOf(level.listing, RUN);
            return run === undefined
              ? Result.failVoid
              : Result.succeed({
                  cursor: level.cursor,
                  status: run.outcome ?? run.position,
                });
          }),
          Stream.takeUntil(({ status }) => status === 'running'),
          Stream.runCollect,
        ),
      );
      // The marker is out before the tail rows below are published, so
      // they reach the view as the tail and not as part of its cold read.
      yield* viewReaches(view.changes, (v) => HashMap.has(v.listing.runs, RUN));
      yield* events.transact((append) => runStateAppend(append)([begun]));
      const shown = yield* Fiber.join(states);
      expect(shown[0]).toMatchObject({ status: 'waiting' });
      expect(shown.at(-1)).toMatchObject({ status: 'running' });
      const cursors = shown.map(({ cursor }) => cursor);
      expect(cursors).toEqual(cursors.toSorted((a, b) => a - b));
    }).pipe(Effect.provide(graph([runStartRow, waiting]))),
  );

  // A cold read holds the newest row of each listing key, so the wait a
  // fork cuts at has a key of its own: one newer position must not hide it.
  it.effect('keeps the fork point of a run read cold in a later turn', () =>
    Effect.gen(function* () {
      const { reader: view } = yield* SessionViewAccess;
      yield* viewReaches(view.changes, (v) => HashMap.has(v.listing.runs, RUN));
      const run = runViewOf(view.current().listing, RUN);
      expect(run).toMatchObject({ position: 'running', forkPoint: 2 });
    }).pipe(
      Effect.provide(
        graph([
          runStartRow,
          waiting,
          {
            type: 'run.position',
            aggregateId: RUN,
            payload: { at: 'turn.begin', turn: 1 },
          },
        ]),
      ),
    ),
  );

  // No table stores a priced row's `usage` row: a display read takes it off
  // the priced row's stored JSON, so that read must agree with the codec.
  it.effect('reads a priced row back with its usage row, cold', () =>
    Effect.gen(function* () {
      const db = yield* Database;
      const rows = yield* db.readDisplay(0, yield* db.currentCommit, []).pipe(
        Stream.runCollect,
        Effect.map((pages) => pages.flatMap((page) => page.rows)),
      );
      expect(rows.map((row) => [row.type, row.commit])).toEqual([
        ['run.start', 1],
        ['run.description', 2],
        ['usage', 2],
      ]);
      expect(rows.at(-1)).toMatchObject({
        usage: { inputTokens: 3, outputTokens: 4, cost: 0.5 },
      });
      expect(rows.at(-1)).not.toHaveProperty('usage.provider');
      const { reader: view } = yield* SessionViewAccess;
      yield* viewReaches(view.changes, (v) => HashMap.has(v.listing.runs, RUN));
      expect(runViewOf(view.current().listing, RUN)?.usage.cost).toBe(0.5);
    }).pipe(
      Effect.provide(
        graph([
          runStartRow,
          {
            type: 'run.description',
            aggregateId: RUN,
            description: 'A title',
            by: 'model',
            usage: {
              inputTokens: 3,
              outputTokens: 4,
              cost: 0.5,
            },
          },
        ]),
      ),
    ),
  );

  it.effect('commits a detached job before the call returns', () =>
    Effect.gen(function* () {
      const events = yield* SessionEvents;
      const before = events.head();
      events.detach((append) =>
        runStateAppend(append)([
          {
            type: 'run.position',
            aggregateId: RUN,
            payload: { at: 'turn.begin', turn: 1 },
          },
        ]),
      );
      // The synchronous door's order is the call: nothing is left queued.
      expect(events.head()).toBeGreaterThan(before);
    }).pipe(Effect.provide(graph([runStartRow]))),
  );

  // Failure mode: a change's signal waited behind one a stalled reader had
  // not taken, so a reader that was up to date never heard the next change.
  it.effect('wakes a reader for each change while another reader stalls', () =>
    Effect.gen(function* () {
      const events = yield* SessionEvents;
      yield* Effect.forkScoped(
        events
          .changed({ transcripts: new Set(), follow: 'listing' })
          .pipe(Stream.runForEach(() => Effect.never)),
      );
      const steps = [
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
        yield* Deferred.make<void>(),
      ];
      yield* Effect.forkScoped(
        events.changed({ transcripts: new Set(), follow: 'listing' }).pipe(
          Stream.zipWithIndex,
          Stream.runForEach(([, step]) => {
            const reached = steps[step];
            return reached === undefined
              ? Effect.void
              : Deferred.succeed(reached, undefined);
          }),
        ),
      );
      for (const [step, reached] of steps.entries()) {
        if (step > 0) events.setLocal({ runsHere: [] });
        yield* Deferred.await(reached);
      }
    }).pipe(Effect.provide(graph([runStartRow]))),
  );

  // Failure mode: a reader slower than the publisher made the publisher
  // keep every batch for it, without end; a bound must not cost it a row.
  it.effect(
    'reads from the store what a reader too far behind was not handed',
    () =>
      Effect.gen(function* () {
        const events = yield* SessionEvents;
        const { reader: view } = yield* SessionViewAccess;
        const database = yield* Database;
        // The view is following before the jobs, so it falls behind too.
        yield* viewReaches(view.changes, (v) =>
          HashMap.has(v.listing.runs, RUN),
        );
        const position = (turn: number) => (append: Append) =>
          runStateAppend(append)([
            {
              type: 'run.position',
              aggregateId: RUN,
              payload: { at: 'turn.begin', turn },
            },
          ]);
        // The tail has read one live row, so it is subscribed, before the
        // jobs it falls behind on: every one commits before it runs again.
        const jobs = 1500;
        const start = events.head() + 1;
        const following = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const tail = yield* Effect.forkScoped(
          events.eventBatches(start - 1).pipe(
            Stream.map((batch) => batch.rows),
            Stream.flattenIterable,
            Stream.tap((event) =>
              event.commit === start
                ? Effect.andThen(
                    Deferred.succeed(following, undefined),
                    Deferred.await(resume),
                  )
                : Effect.void,
            ),
            Stream.map((row) => row.commit),
            Stream.takeUntil((commit) => commit >= start + jobs),
            Stream.runCollect,
          ),
        );
        yield* events.transact(position(0));
        yield* Deferred.await(following);
        // A deletion can leave both SQLite and the recent rows while
        // the reader is still busy with the first event.
        const removed = yield* events.removeRun(
          NEWER,
          start - 1,
          events.noticeHead(),
        );
        assert(removed);
        yield* database.deletions.collect(removed, () => Effect.void);
        for (let turn = 1; turn < jobs; turn++) events.detach(position(turn));
        yield* Deferred.succeed(resume, undefined);
        expect(events.head()).toBe(start + jobs);
        // A missing prefix means a gap, even if the latest row is held.
        const last = start + jobs;
        expect(events.recentRows(start, last)).toBeUndefined();
        expect(
          events.recentRows(last - 1, last)?.map((row) => row.commit),
        ).toEqual([last]);
        // Every row, once, in order.
        expect(yield* Fiber.join(tail)).toEqual(
          Array.from({ length: jobs + 1 }, (_, index) => start + index),
        );
        yield* viewReaches(view.changes, (v) => v.cursor >= start + jobs);
      }).pipe(Effect.provide(graph([runStartRow, runStart(NEWER)]))),
  );

  it.effect('runs no job that reached the publisher after it closed', () =>
    Effect.gen(function* () {
      // The step budget decides where the scheduler first takes the
      // publishing fiber off: over these budgets, one suspends it between the
      // publisher's closed check and its transaction, where the close lands.
      for (let budget = 2; budget < 80; budget++) {
        const ranAfterClose = yield* Effect.gen(function* () {
          const events = yield* SessionEvents;
          let closed = false;
          let ranClosed = false;
          const publishing = yield* Effect.forkChild(
            events
              .transact(() =>
                Effect.sync(() => {
                  ranClosed = closed;
                }),
              )
              .pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, budget)),
            { startImmediately: true },
          );
          yield* events.close;
          closed = true;
          yield* Fiber.await(publishing);
          return ranClosed;
        }).pipe(Effect.provide(graph([runStartRow])));
        expect(ranAfterClose, `budget ${budget}`).toBe(false);
      }
    }),
  );
});

/**
 * The store itself: the event tables and the one write path that assigns
 * seq and commit. These assertions are the acceptance for the schema and
 * the publisher.
 */
describe('the session event table and its one publisher', () => {
  const roots: string[] = [];
  const workspace = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'texra-substrate-'));
    roots.push(root);
    return root;
  };
  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  const substrate = (storage: string, plugins = storePluginsLayer) =>
    databaseLayer('persistent').pipe(
      Layer.provideMerge(Layer.succeed(SessionWorkspace)({ storage })),
      Layer.provide(plugins),
      Layer.provide(nodePlatformLayer),
      Layer.fresh,
    );

  const olderStart = runStart(OLDER);

  /** A connection of the kind another host process would open, on the file
   *  name a session root gives its database. */
  const reader = (storage: string): DatabaseSync => {
    const db = new DatabaseSync(join(storage, 'texra.project-v1.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  };

  /** Run `sql` on the store file of `storage`, on a connection of its own. */
  const execOn = (storage: string, sql: string): void => {
    const raw = reader(storage);
    try {
      raw.exec(sql);
    } finally {
      raw.close();
    }
  };

  /** A store holding one run row, then re-stamped as another build's. */
  const storeOfFormat = (storage: string, format: number) =>
    Database.pipe(
      Effect.flatMap((database) => database.appendAll([runStartRow])),
      Effect.provide(substrate(storage)),
      Effect.andThen(
        Effect.sync(() => execOn(storage, `PRAGMA user_version = ${format}`)),
      ),
    );

  it.effect('starts a fresh project history beside a development store', () =>
    Effect.gen(function* () {
      const storage = workspace();
      const previous = join(storage, 'texra.db');
      const old = new DatabaseSync(previous);
      try {
        old.exec(
          'CREATE TABLE marker (id INTEGER); INSERT INTO marker VALUES (1); PRAGMA user_version = 106',
        );
      } finally {
        old.close();
      }
      const bytes = readFileSync(previous);
      yield* Effect.gen(function* () {
        const db = yield* Database;
        expect(yield* db.currentCommit).toBe(0);
        yield* db.appendAll([runStartRow]);
      }).pipe(Effect.provide(substrate(storage)));
      expect(readFileSync(previous)).toEqual(bytes);
      const fresh = reader(storage);
      try {
        expect(fresh.prepare('SELECT count(*) AS n FROM event').get()?.n).toBe(
          1,
        );
      } finally {
        fresh.close();
      }
    }),
  );

  it.effect('moves a truncated store aside and opens a fresh one', () =>
    // A store cut short (a copy that stopped part way) is kept beside the
    // fresh store, unchanged: cut inside its header SQLite reports it not a
    // database, and cut inside its first page, damaged at the first read.
    Effect.forEach([20, 100], (length) => {
      const storage = workspace();
      return Effect.gen(function* () {
        yield* storeOfFormat(storage, 101);
        const file = join(storage, 'texra.project-v1.db');
        const truncated = readFileSync(file).subarray(0, length);
        rmSync(`${file}-wal`, { force: true });
        rmSync(`${file}-shm`, { force: true });
        writeFileSync(file, truncated);
        const opened = yield* Effect.gen(function* () {
          const database = yield* Database;
          return {
            movedAside: database.reads.movedAside,
            commit: yield* database.currentCommit,
          };
        }).pipe(Effect.provide(substrate(storage)));
        expect(opened, `cut at ${length} bytes`).toEqual({
          movedAside: {
            path: file,
            aside: expect.stringMatching(/texra\.project-v1\.db\.corrupt-\d+$/),
          },
          commit: 0,
        });
        if (opened.movedAside == null) throw new Error('nothing moved aside');
        expect(readFileSync(opened.movedAside.aside)).toEqual(truncated);
        // Each open above released its store, so nothing holds the files:
        // Windows refuses to remove a file that a connection still holds.
        rmSync(storage, { recursive: true });
      });
    }),
  );

  it.effect(
    'keeps a plugin fact for the next process when the one rebuilding the listing skips its version',
    () =>
      Effect.gen(function* () {
        const storage = workspace();
        const kind = { plugin: 'notes', kind: 'note' };
        const note = { ...kind, version: 1, value: 'Check the proof.' };
        const before = yield* Effect.flatMap(Database, (db) =>
          db
            .appendAll([
              runStartRow,
              { type: 'plugin.fact', aggregateId: RUN, ...note },
            ])
            .pipe(Effect.as(db.revision)),
        ).pipe(Effect.provide(substrate(storage)));

        execOn(
          storage,
          "UPDATE projection_state SET version = version - 1 WHERE name = 'listing'",
        );
        const v2 = Layer.succeed(ToolRegistry)(
          toolTable([
            {
              id: 'notes',
              factKinds: [{ ...kind, version: 2, schema: Schema.String }],
            },
          ]),
        );
        const record = Effect.flatMap(Database, (db) => db.reads.facts(RUN));
        yield* Effect.gen(function* () {
          expect((yield* record)?.facts).toEqual({});
          // A window reconnecting at the old cursor must read the listing again.
          expect.soft((yield* Database).revision).not.toBe(before);
        }).pipe(Effect.provide(substrate(storage, v2)));

        // Without the plugin the record must still tell resume what is missing.
        const next = yield* record.pipe(Effect.provide(substrate(storage)));
        expect(next?.facts).toMatchObject({
          'notes/note': {
            ...note,
            unavailable: expect.stringContaining('version 1'),
          },
        });
      }),
  );

  it.effect(
    'skips a row that does not decode, and the run still reads and lists from the rest',
    () => {
      const storage = workspace();
      const corrupt = (commit: number, data: string) =>
        Effect.sync(() =>
          execOn(
            storage,
            `UPDATE event SET data = '${data}' WHERE "commit" = ${commit};`,
          ),
        );
      return Effect.gen(function* () {
        // The store is held while open, so a row is damaged between opens.
        const report: SessionRowDraft = {
          type: 'run.report',
          aggregateId: runStartRow.aggregateId,
          report: 'Checked.',
        };
        yield* Effect.flatMap(Database, (db) =>
          db.appendAll([runStartRow, olderStart, waiting, report]),
        ).pipe(Effect.provide(substrate(storage)));
        // A record whose row stopped decoding still reads, without it.
        yield* corrupt(4, '{');
        expect(
          yield* Effect.flatMap(Database, (db) =>
            db.reads.facts(runStartRow.aggregateId),
          ).pipe(Effect.provide(substrate(storage))),
        ).not.toBeNull();
        // So does the run's history: every row but the one skipped.
        yield* corrupt(3, '{}');
        const commits = yield* Effect.flatMap(Database, (db) =>
          db.reads.rows(runStartRow.aggregateId, ROW_TYPES),
        ).pipe(
          Effect.map((rows) => rows.map((row) => row.commit)),
          Effect.provide(substrate(storage)),
        );
        expect(commits).toContain(1);
        expect(commits).not.toContain(3);
        // A fresh session lists both runs, neither marked: the run with the
        // skipped rows offers what any idle run offers, not only deletion.
        yield* Effect.gen(function* () {
          const { reader: view } = yield* SessionViewAccess;
          yield* viewReaches(
            view.changes,
            (v) =>
              HashMap.has(v.listing.runs, OLDER) &&
              HashMap.has(v.listing.runs, RUN),
          );
          const run = runViewOf(view.current().listing, RUN);
          expect(run?.statusNotice).toBeNull();
          expect(run?.actions).toContain('rename');
        }).pipe(
          Effect.provide(graph([], substrate(storage).pipe(Layer.orDie))),
          Effect.scoped,
        );
        // A start row that does not decode: the run keeps its place in the
        // list, but its record reads as none, so nothing resumes it from an
        // identity, parent, grants and budget no row states.
        yield* corrupt(1, '{}');
        expect(
          yield* Effect.flatMap(Database, (db) =>
            db.reads.facts(runStartRow.aggregateId),
          ).pipe(Effect.provide(substrate(storage))),
        ).toBeNull();
        yield* Effect.gen(function* () {
          const { reader: view } = yield* SessionViewAccess;
          yield* viewReaches(view.changes, (v) =>
            HashMap.has(v.listing.runs, RUN),
          );
        }).pipe(
          Effect.provide(graph([], substrate(storage).pipe(Layer.orDie))),
          Effect.scoped,
        );
      });
    },
  );

  it.effect('refuses a store of a newer schema and changes nothing', () => {
    const storage = workspace();
    const format = 9999;
    return Effect.gen(function* () {
      yield* storeOfFormat(storage, format);
      const failure = yield* Effect.flip(
        Database.pipe(Effect.provide(substrate(storage))),
      );
      expect(failure._tag).toBe('DatabaseOpenFailed');
      expect(failure.message).toContain('a newer build opens it');
      const stored = reader(storage);
      try {
        expect(stored.prepare('PRAGMA user_version').get()).toEqual({
          user_version: format,
        });
        expect(
          stored.prepare('SELECT count(*) AS rows FROM event').get(),
        ).toEqual({ rows: 1 });
      } finally {
        stored.close();
      }
    });
  });

  it.effect(
    'assigns a dense seq per aggregate and one commit order across them',
    () => {
      const storage = workspace();
      return Effect.gen(function* () {
        const db = yield* Database;
        const now = yield* Clock.currentTimeMillis;
        const first = yield* db.appendAll([runStartRow, olderStart, waiting]);
        const second = yield* db.appendAll([begun]);

        expect(
          [...first, ...second].map((e) => [e.aggregateId, e.seq, e.commit]),
        ).toEqual([
          [RUN, 1, 1],
          [OLDER, 1, 2],
          [RUN, 2, 3],
          [RUN, 3, 4],
        ]);
        // `at` is the layer's own clock: no caller passes it.
        expect(first.every((e) => e.at === now)).toBe(true);
        expect(yield* db.currentCommit).toBe(4);
        // A run begins with exactly one `run.start` (decision 9): a second
        // creation of a live run is the caller's defect, and the sequence it
        // allocated rolls back with it.
        const again = yield* Effect.exit(db.appendAll([runStartRow]));
        expect(Exit.isFailure(again) && Cause.hasDies(again.cause)).toBe(true);
        expect((yield* db.appendAll([waiting]))[0]?.seq).toBe(4);
        expect(yield* db.currentCommit).toBe(5);
      }).pipe(Effect.provide(substrate(storage)));
    },
  );

  it.effect('fails the read of a value that no longer decodes, typed', () => {
    const storage = workspace();
    return Effect.gen(function* () {
      const db = yield* Database;
      const name = 'regression-family';
      yield* db.values.modify({ name, schema: Schema.String }, ['k'], () =>
        Result.succeed(['written', { k: 'a string' }] as const),
      );
      // The same family read with a schema its stored value fails.
      const failed = yield* Effect.flip(
        db.values.get({ name, schema: Schema.Finite }, 'k'),
      );
      expect(failed._tag).toBe('DatabaseReadFailed');
    }).pipe(Effect.provide(substrate(storage)));
  });

  it.effect('reopens at the committed ordinal and never reuses one', () => {
    const storage = workspace();
    const append = Effect.gen(function* () {
      const db = yield* Database;
      return yield* db.appendAll([runStartRow, waiting]);
    }).pipe(Effect.provide(substrate(storage)));
    return Effect.gen(function* () {
      yield* append;
      // A second host process deletes the whole aggregate: the foreign-key
      // cascade takes its events with it, and the AUTOINCREMENT high-water mark
      // stays where it was, so no cursor already handed out is invalidated.
      yield* Effect.sync(() => {
        const raw = reader(storage);
        try {
          raw.exec('PRAGMA foreign_keys = ON');
          raw
            .prepare(
              "DELETE FROM event_sequence WHERE kind = 'run' AND logical_id = ?",
            )
            .run(RUN);
          expect(raw.prepare('SELECT COUNT(*) AS n FROM event').get()?.n).toBe(
            0,
          );
        } finally {
          raw.close();
        }
      });

      const reopened = yield* Effect.gen(function* () {
        const db = yield* Database;
        return {
          commit: yield* db.currentCommit,
          next: yield* db.appendAll([runStartRow]),
        };
      }).pipe(Effect.provide(substrate(storage)));

      expect(reopened.commit).toBe(2);
      expect(reopened.next.map((e) => e.commit)).toEqual([3]);
    });
  });

  /**
   * Outlined strings: a long string is stored once in `event_blob` and the
   * row holds a reference. Failure modes: a string of 4 KB or
   * more reads back changed (a lone surrogate among them), or its object's
   * key order does; a payload's own `$b` or `$$b` key reads as a reference or
   * loses a `$`; the same string is stored once per row, not once per store;
   * a damaged blob reads as text instead of blocking its aggregate; deleting
   * a run collects a blob another run still references, or keeps one nobody
   * does.
   */
  it.effect(
    'stores a large string once, compressed, and reads it exact',
    () => {
      const storage = workspace();
      const shared = `${'\\frac{a}{b} — ünïcode\n'.repeat(300)}end`;
      const solo = `\uD800${'y'.repeat(4096)}`;
      const card = (run: RunId, args: object): SessionRowDraft => ({
        type: 'tool.start',
        aggregateId: run,
        logId: 'call-1',
        toolName: 'script',
        input: { script: shared, args: { ...args, $b: 'mine', $$b: [shared] } },
      });
      const drafts = [
        runStartRow,
        olderStart,
        card(RUN, { solo }),
        card(OLDER, {}),
      ];
      const count = (table: string) =>
        Effect.sync(() =>
          readStoreSnapshot(
            storage,
            (raw) => raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n,
          ),
        );
      const remove = (run: RunId) =>
        Effect.gen(function* () {
          const db = yield* Database;
          yield* db.appendAll([
            {
              type: 'run.removed',
              aggregateId: run,
            },
          ]);
          yield* (yield* deletionCollector()).pending;
        });
      const opened = Layer.merge(substrate(storage), nodePlatformLayer);
      return Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const db = yield* Database;
          yield* db.appendAll(drafts);
          const cards = (yield* rowsOf(
            db,
            runStartRow.aggregateId,
            olderStart.aggregateId,
          )).filter((event) => event.type === 'tool.start');
          expect(cards.map(({ input }) => JSON.stringify(input))).toEqual(
            drafts
              .slice(2)
              .map((draft) => JSON.stringify('input' in draft && draft.input)),
          );
          const stored = readStoreSnapshot(storage, (raw) => ({
            data: raw
              .prepare("SELECT data FROM event WHERE type = 'tool.start'")
              .all()
              .map((row) => String(row.data)),
            sizes: raw
              .prepare('SELECT length(value) AS n FROM blob ORDER BY n DESC')
              .all()
              .map((row) => Number(row.n)),
          }));
          expect(stored.data.every((text) => !text.includes(shared))).toBe(
            true,
          );
          expect(stored.data[0]).toContain('"$$b":"mine","$$$b":[{"$b":"');
          expect(stored.sizes).toHaveLength(2);
          expect(stored.sizes[0]).toBeLessThan(shared.length / 10);
          yield* remove(RUN);
          expect(yield* count('blob')).toBe(1);
          expect(yield* count('event_blob')).toBe(1);
        }).pipe(Effect.provide(opened));
        // The store is held while open: the blob is damaged between opens.
        yield* Effect.sync(() =>
          execOn(storage, "UPDATE blob SET value = X'28b52ffd0000'"),
        );
        yield* Effect.gen(function* () {
          const fresh = yield* Database;
          // A row whose blob no longer reads is skipped; the rest read.
          const rows = yield* fresh.reads.rows(OLDER, ROW_TYPES);
          expect(rows.some((row) => row.type === 'tool.start')).toBe(false);
          yield* remove(OLDER);
          expect(yield* count('blob')).toBe(0);
        }).pipe(Effect.provide(opened));
      });
    },
  );

  it.effect(
    'only a committed text restoration invalidates earlier read positions',
    () => {
      const storage = workspace();
      const card = (logId: string): SessionRowDraft => ({
        type: 'tool.start',
        aggregateId: RUN,
        logId,
        toolName: 'script',
        input: { script: 'x'.repeat(4096) },
      });
      return Effect.gen(function* () {
        yield* Effect.flatMap(Database, (db) =>
          db.appendAll([runStartRow, card('original')]),
        ).pipe(Effect.provide(substrate(storage)));
        execOn(storage, 'PRAGMA foreign_keys = OFF; DELETE FROM blob');

        const before = yield* Effect.gen(function* () {
          const db = yield* Database;
          // The text was written, then a duplicate start rolled back the batch.
          const failed = yield* Effect.exit(
            db.appendAll([card('retry'), runStartRow]),
          );
          expect(Exit.isFailure(failed)).toBe(true);
          yield* db.appendAll([begun]);
          return db.revision;
        }).pipe(Effect.provide(substrate(storage)));

        yield* Effect.gen(function* () {
          const db = yield* Database;
          expect(db.revision).toBe(before);
          yield* db.appendAll([card('retry')]);
          expect((yield* db.reads.conversation(RUN, 'all')).count).toBe(1);
        }).pipe(Effect.provide(substrate(storage)));

        yield* Effect.gen(function* () {
          const db = yield* Database;
          expect(db.revision).not.toBe(before);
          expect((yield* db.reads.conversation(RUN, 'all')).count).toBe(2);
        }).pipe(Effect.provide(substrate(storage)));
      });
    },
  );

  it.effect('closes a run tree with its dependents and collects it', () => {
    const storage = workspace();
    return Effect.gen(function* () {
      const first = yield* Database;
      const root = runStartRow.aggregateId;
      // A child run hangs under the run that launched it.
      const child = runStart(CHILD, { parent: { id: RUN, call: null } });
      // Every aggregate this case writes, the unrelated run's among them.
      const stored = rowsOf(first, root, olderStart.aggregateId, CHILD, NEWER);
      const initial = yield* first.appendAll([runStartRow, olderStart, child]);
      const initialCommit = initial[0]?.commit;
      assert(initialCommit !== undefined, 'nothing appended');
      expect((yield* first.aggregateState([CHILD]))[0]?.parentId).toBe(root);
      expect(yield* stored).toEqual(initial);
      const committed = [
        ...(yield* first.appendAll([waiting])),
        ...(yield* first.runRemoval(root, initialCommit)),
      ];
      expect(committed.at(-1)).toMatchObject({
        type: 'run.removed',
        runIds: [RUN, CHILD],
      });
      expect((yield* first.reads.rows(root, ROW_TYPES)).at(-1)).toEqual(
        committed.at(-1),
      );
      expect(committed.map((row) => [row.seq, row.commit])).toEqual([
        [2, 4],
        [3, 5],
      ]);
      expect(
        (yield* first.aggregateState([root, CHILD])).every((row) => row.closed),
      ).toBe(true);
      // A late row of the closed child refuses its writer.
      expect(
        (yield* Effect.flip(
          first.appendAll([{ type: 'run.activate', aggregateId: CHILD }]),
        ))._tag,
      ).toBe('DatabaseAggregateClosed');
      expect(yield* first.currentCommit).toBe(5);
      const removal = committed.at(-1);
      assert(removal?.type === 'run.removed', 'no deletion marker');
      // What removing a run directory raises when the directory refuses it.
      const cleanupError = PlatformError.systemError({
        _tag: 'PermissionDenied',
        module: 'FileSystem',
        method: 'remove',
        description: 'The generated directory is not writable.',
      });
      // A failed cleanup keeps the deletion marker for the next pass.
      expect(
        yield* Effect.flip(
          first.deletions.collect(removal, () => Effect.fail(cleanupError)),
        ),
      ).toBe(cleanupError);
      expect((yield* first.reads.rows(root, ROW_TYPES)).at(-1)).toEqual(
        removal,
      );
      const unrelated = runStart(NEWER);
      yield* first.deletions.collect(removal, (ids) =>
        Effect.gen(function* () {
          expect(ids).toEqual([RUN, CHILD]);
          // Cleanup runs outside the database write permit: unrelated
          // runs remain writable while generated files are removed.
          yield* first.appendAll([unrelated]);
        }),
      );
      expect(yield* first.aggregateState([root, CHILD])).toEqual([]);
      // Collecting it again, as the open's pass would, is a no-op.
      const again = vi.fn(() => Effect.void);
      yield* first.deletions.collect(removal, again);
      expect(again).not.toHaveBeenCalled();
      expect((yield* stored).map((event) => event.aggregateId)).toEqual([
        olderStart.aggregateId,
        unrelated.aggregateId,
      ]);
      // A removal admitted against the run's earlier lifetime is refused as
      // such, never as a failed write.
      const replacement = yield* first.appendAll([runStartRow]);
      expect(
        (yield* Effect.flip(first.runRemoval(root, initialCommit)))._tag,
      ).toBe('RunChanged');
      expect(yield* first.reads.rows(root, ROW_TYPES)).toEqual(replacement);
      expect((yield* first.aggregateState([root]))[0]?.closed).toBe(false);
      // The production worker removes the recorded generated directory,
      // never a sibling or a linked file outside that directory.
      const runs = join(storage, WORKSPACE_STORAGE_LAYOUT.runs);
      const outside = join(storage, 'outside-runs');
      yield* Effect.sync(() => {
        mkdirSync(outside);
        writeFileSync(join(outside, 'keep.tex'), 'outside');
        symlinkSync(outside, runs, 'dir');
      });
      yield* first.appendAll([
        { type: 'run.removed', aggregateId: unrelated.aggregateId },
      ]);
      yield* (yield* deletionCollector()).pending;
      expect(existsSync(join(outside, 'keep.tex'))).toBe(true);
      expect(
        yield* first.aggregateState([unrelated.aggregateId]),
      ).toMatchObject([{ closed: true }]);
      yield* Effect.sync(() => rmSync(runs));
      const generated = join(storage, WORKSPACE_STORAGE_LAYOUT.runs, 'ef56ab');
      const sibling = join(storage, WORKSPACE_STORAGE_LAYOUT.runs, 'fe78bc');
      const accepted = join(storage, 'accepted.tex');
      yield* Effect.sync(() => {
        mkdirSync(generated, { recursive: true });
        mkdirSync(sibling);
        writeFileSync(join(generated, 'output.tex'), 'generated');
        writeFileSync(accepted, 'accepted workspace output');
        symlinkSync(accepted, join(generated, 'reference.tex'));
      });
      yield* (yield* deletionCollector()).pending;
      expect(existsSync(generated)).toBe(false);
      expect(existsSync(sibling)).toBe(true);
      expect(existsSync(accepted)).toBe(true);
      expect(yield* first.aggregateState([unrelated.aggregateId])).toEqual([]);
    }).pipe(Effect.provide(Layer.merge(substrate(storage), nodePlatformLayer)));
  });

  it.effect(
    "a run's removal closes its child runs and names their files",
    () => {
      const storage = workspace();
      const runId = Schema.decodeUnknownSync(RunIdSchema);
      const [parent, child, grandchild, deletedFirst] = [
        'a1a1a1',
        'b2b2b2',
        'c3c3c3',
        'd4d4d4',
      ].map((id) => runId(id));
      const under = (id: RunId, over: RunId) =>
        runStart(id, { parent: { id: over, call: null } });
      return Effect.gen(function* () {
        const store = yield* Database;
        const [started] = yield* store.appendAll([
          runStart(parent),
          under(child, parent),
          under(grandchild, child),
          under(deletedFirst, parent),
        ]);
        assert(started !== undefined, 'nothing appended');
        // A child deleted on its own first, its collection still pending.
        const [childStart] = yield* store.aggregateState([deletedFirst]);
        assert(childStart?.startCommit != null, 'no child start');
        const [childRemoved] = yield* store.runRemoval(
          deletedFirst,
          childStart.startCommit,
        );
        const [removed] = yield* store.runRemoval(parent, started.commit);
        // Each marker names the files it alone cleans up.
        expect([childRemoved, removed]).toMatchObject([
          { type: 'run.removed', runIds: [deletedFirst] },
          { type: 'run.removed', runIds: [parent, child, grandchild] },
        ]);
        expect(
          (yield* store.aggregateState([child, grandchild])).map(
            (state) => state.closed,
          ),
        ).toEqual([true, true]);
        assert(
          childRemoved?.type === 'run.removed' &&
            removed?.type === 'run.removed',
          'no deletion markers',
        );
        // The parent's collection first leaves the earlier marker's run to
        // that marker, which still collects it.
        const cleaned: (readonly RunId[])[] = [];
        const record = (ids: readonly RunId[]) =>
          Effect.sync(() => void cleaned.push(ids));
        yield* store.deletions.collect(removed, record);
        yield* store.deletions.collect(childRemoved, record);
        expect(cleaned).toEqual([[parent, child, grandchild], [deletedFirst]]);
        expect(
          yield* store.aggregateState([parent, child, deletedFirst]),
        ).toEqual([]);
      }).pipe(Effect.provide(substrate(storage)));
    },
  );

  /**
   * Two OS processes on one file: a session holds its store exclusively,
   * so a second process opening it is refused at open with the message a
   * host shows, and writes nothing. Failure modes: the second process opens
   * and appends (two writers on one log); it waits in SQLite's busy handler
   * instead of failing; the holder's own appends are disturbed; and a
   * store nothing holds is refused.
   */
  it.live(
    'refuses a store another OS process holds',
    () => {
      const storage = workspace();
      const own = RUN;
      const theirs = OLDER;
      const writer = (): Effect.Effect<{
        code: number | null;
        stderr: string;
      }> =>
        Effect.promise(async () => {
          const bundled = await bundleStoreWriter(storage);
          const child = spawn(process.execPath, [bundled, storage, OLDER], {
            stdio: ['ignore', 'inherit', 'pipe'],
          });
          let stderr = '';
          child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString();
          });
          const code = await new Promise<number | null>((done) =>
            child.on('exit', (exit) => done(exit)),
          );
          return { code, stderr };
        });
      return Effect.gen(function* () {
        const refused = yield* Effect.gen(function* () {
          const db = yield* Database;
          yield* db.appendAll([runStartRow]);
          const refused = yield* writer();
          expect(yield* db.appendAll([waiting])).toMatchObject([{ commit: 2 }]);
          expect(yield* db.aggregateState([theirs])).toEqual([]);
          expect((yield* rowsOf(db, own)).map((row) => row.commit)).toEqual([
            1, 2,
          ]);
          return refused;
        }).pipe(Effect.provide(substrate(storage)));
        expect(refused.code).not.toBe(0);
        expect(refused.stderr).toContain(STORE_HELD_MESSAGE);
        // Closed here, the store is the next process's.
        const free = yield* writer();
        expect(free, free.stderr).toMatchObject({ code: 0 });
        expect(
          yield* Effect.flatMap(Database, (db) =>
            db.aggregateState([theirs]),
          ).pipe(Effect.provide(substrate(storage))),
        ).toMatchObject([{ closed: false }]);
      });
    },
    30_000,
  );
});
