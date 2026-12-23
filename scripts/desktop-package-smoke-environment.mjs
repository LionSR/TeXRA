import { Effect } from 'effect';

import { loadDatabaseFixture } from './bundle-fixture.mjs';
import { testLaunchEnv } from './isolated-home.mjs';

const PASSTHROUGH_ENV =
  /^(?:COLORTERM|COMSPEC|DBUS_SESSION_BUS_ADDRESS|DISPLAY|LANG|LANGUAGE|LC_\w+|(?:DY)?LD_LIBRARY_PATH|PATH|PATHEXT|SHELL|SYSTEMROOT|TEMP|TERM|TMP|TMPDIR|WAYLAND_DISPLAY|WINDIR|XAUTHORITY|XDG_(?:CURRENT_DESKTOP|DATA_DIRS|RUNTIME_DIR|SESSION_TYPE))$/i;

/**
 * Build the packaged-smoke child environment from an explicit system-variable
 * allowlist. Signing credentials and future job-level secrets are excluded by
 * default rather than depending on a synchronized denylist.
 */
export function buildDesktopSmokeEnvironment(sourceEnvironment, paths) {
  return {
    ...Object.fromEntries(
      Object.entries(sourceEnvironment).filter(([name]) =>
        PASSTHROUGH_ENV.test(name),
      ),
    ),
    ...testLaunchEnv(paths.profile),
    ELECTRON_ENABLE_LOGGING: '1',
    NODE_ENV: 'production',
  };
}

/**
 * Seed the data root (`<home>/.texra`) through the same project-record owner
 * as the application, on a handle over its global root.
 */
export async function rememberOpenProject(dataRoot, workspaceRoot) {
  const fixture = await loadDatabaseFixture();
  // The database open spawns through the Node spawner the application's
  // runtime serves.
  await Effect.runPromise(
    Effect.gen(function* () {
      const { values } = yield* fixture.GlobalDatabase;
      const records = fixture.openDesktopProjectRecords(values);
      yield* records.activate(workspaceRoot);
    }).pipe(
      Effect.provide(
        fixture.globalDatabaseLayer(fixture.resolveGlobalStoragePath(dataRoot)),
      ),
      Effect.provide(fixture.appNamespaceLayer),
      Effect.provide(fixture.nodePlatformServices),
    ),
  );
}
