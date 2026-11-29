import type * as SessionDatabase from './fixtures/sessionDatabase.ts';

export type DatabaseFixture = typeof SessionDatabase;

export function loadDatabaseFixture(): Promise<DatabaseFixture>;
