/** Stores kept as files through `node:sqlite`. */
import * as SqliteClient from '@effect/sql-sqlite-node/SqliteClient';
import { Layer } from 'effect';

import type { StoreDriver } from '@shared/session/storeDriver';
import { nodeFileServices } from '@utils/files/fsDurability';

import { fileStore } from './fileStore';

/** The driver every host runs on, and `nodePlatform` unless it is given a
 *  `store`. */
export const nodeStore: Layer.Layer<StoreDriver> = fileStore(
  SqliteClient.make,
).pipe(Layer.provide(nodeFileServices));
