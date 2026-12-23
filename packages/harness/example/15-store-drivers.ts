/**
 * Example 15 — where the stores are kept (`StoreDriver`).
 *
 * `nodePlatform` keeps them in SQLite files. Its `store` option takes another
 * driver: `bunStore` for a program run by Bun, `durableObjectStore` for a
 * Durable Object (example 16), or your own over any SQLite that answers in
 * the calling turn.
 *
 * 1. Runs `checkStoreDriver` on this runtime's driver: what Worldline relies
 *    on from every driver. Point it at yours.
 * 2. Checks what a driver over files adds: a damaged store is moved aside, not
 *    overwritten.
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Effect } from 'effect';
import { StoreDriver, type StoreLocation } from '@texra-ai/worldline';

import { checkStoreDriver, holds, prepareItems } from './_stores.ts';
import { makeExampleWorkspace } from './_support.ts';

const { workspace, platform } = await makeExampleWorkspace();

const program = Effect.gen(function* () {
  yield* checkStoreDriver(join(workspace, 'checked'));
  console.log('[15] the driver holds what Worldline relies on');

  const driver = yield* StoreDriver;
  const project: StoreLocation = {
    kind: 'project',
    directory: join(workspace, 'files'),
    name: 'files.db',
    create: true,
  };
  yield* Effect.scoped(driver.open(project, prepareItems));
  writeFileSync(join(project.directory, project.name), 'not a database');
  const { movedAside } = yield* Effect.scoped(
    driver.open(project, prepareItems),
  );
  yield* holds('a damaged store is moved aside', movedAside !== null);
  console.log('[15] a damaged store was moved aside, and a new one opened');
}).pipe(Effect.provide(platform.services));

await Effect.runPromise(program);
