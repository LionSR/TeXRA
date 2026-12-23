/** Stores kept as files through Bun's own SQLite, `bun:sqlite`. */
import * as SqliteClient from '@effect/sql-sqlite-bun/SqliteClient';
import { Layer } from 'effect';

import type { StoreDriver } from '@shared/session/storeDriver';
import { nodeFileServices } from '@utils/files/fsDurability';

import { fileStore } from './fileStore';

/** The driver a program run by Bun hands `nodePlatform` as its `store`. */
export const bunStore: Layer.Layer<StoreDriver> = fileStore(
  SqliteClient.make,
).pipe(Layer.provide(nodeFileServices));
