/**
 * Stores through Bun's own SQLite, for a program run by Bun:
 * `nodePlatform({ …, store: bunStore })`.
 *
 * It opens the same files Node does. `nodePlatform` alone also runs under Bun
 * 1.4 and later, through Bun's `node:sqlite`. Needs the optional peer
 * `@effect/sql-sqlite-bun`.
 */
export { bunStore } from '@platform/defaults/bunStore';
