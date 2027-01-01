import { mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';

import { Effect, Layer } from 'effect';

import type { RunId } from '@texra-ai/worldline/schemas';
import type { Database } from '../../../../scripts/fixtures/sessionDatabase';
import {
  loadDatabaseFixture,
  type DatabaseFixture,
} from '../../../../scripts/bundle-fixture.mjs';
import { stopServices } from '../../../../scripts/texra-services.mjs';

import {
  closeTexraApp,
  dismissOnboarding,
  expect,
  findWorkspaceStoragePath,
  test,
  type LaunchedApp,
  type Profile,
} from './electronApp.js';
import { withStoreCopy } from './workspaceStorageFixture.js';

// One id per run: the aggregate's logical id is the run id, and the agent
// name the tab shows comes from the run's identity, not from the id.
const WAITING_RUN = 'a11ce1' as RunId;
const ORPHAN_RUN = 'baddad' as RunId;

/** Both canonical runs' rows and the store's last commit: a rewrite or a
 *  new row changes one of them. */
const canonicalRows = (fixture: DatabaseFixture) =>
  Effect.gen(function* () {
    const database = yield* fixture.Database;
    const types = fixture.SessionRowSchema.members.map(
      (schema) => schema.fields.type.literal,
    );
    return {
      commit: yield* database.currentCommit,
      runs: yield* Effect.forEach([WAITING_RUN, ORPHAN_RUN], (runId) =>
        database.reads.rows(runId, types),
      ),
    };
  });

/** Open the same C1 database implementation used by the application. */
function inEventDatabase<A, E>(
  fixture: DatabaseFixture,
  storagePath: string,
  operation: Effect.Effect<A, E, Database>,
) {
  return Effect.runPromise(
    // The bundled fixture's layers are untyped (it is loaded from the built
    // bundle), so the service they provide cannot be checked here.
    // @effect-diagnostics-next-line missingEffectContext:off
    operation.pipe(
      Effect.provide(
        fixture
          .databaseLayer('persistent', storagePath)
          .pipe(
            Layer.provide(
              Layer.mergeAll(
                fixture.nodePlatformServices,
                fixture.appNamespaceLayer,
                Layer.succeed(fixture.ToolRegistry)(
                  fixture.toolTable(fixture.harnessBuiltins),
                ),
              ),
            ),
          ),
      ),
    ),
  );
}

async function writeCanonicalRunFixtures(
  fixture: DatabaseFixture,
  storagePath: string,
) {
  return inEventDatabase(
    fixture,
    storagePath,
    Effect.gen(function* () {
      const database = yield* fixture.Database;
      const fixtures = [
        {
          runId: WAITING_RUN,
          agent: 'e2e-waiting',
          step: 'waiting' as const,
          model: 'anthropic/claude-fable-5-2',
        },
        {
          runId: ORPHAN_RUN,
          agent: 'e2e-orphan',
          step: 'turn.begin' as const,
          // A model routed through another provider: no one maker to name.
          model: 'others/meta-llama/llama-3.1-405b-instruct',
        },
      ];
      for (const runFixture of fixtures) {
        const id = runFixture.runId;
        yield* database.appendAll([
          {
            type: 'run.start',
            maxCostUsd: null,
            aggregateId: id,
            identity: { kind: 'agent', agent: runFixture.agent },
            takesFollowUps: true,
            parent: null,
            provenance: null,
          },
          { type: 'run.activate', aggregateId: id },
          {
            type: 'run.config',
            aggregateId: id,
            config: {
              label: runFixture.agent,
              system: '',
              tools: [],
              model: runFixture.model,
              instruction: '',
              inputFiles: [],
              contextFiles: [],
              mediaFiles: [],
              skills: [],
            },
          },
          {
            type: 'log',
            aggregateId: id,
            level: 'info',
            message: `Saved history for ${runFixture.agent}.`,
          },
          {
            type: 'run.position',
            aggregateId: id,
            payload: { at: runFixture.step, turn: 0 },
          },
        ]);
      }
      // These rows belong to a stopped writer. The next process must read
      // each run's status from its recorded loop position, without
      // rewriting a single row.
      return yield* canonicalRows(fixture);
    }),
  );
}

async function processId(launched: LaunchedApp): Promise<number> {
  return launched.app.evaluate(() => process.pid);
}

/**
 * Write both canonical runs into `profile`'s project store between launches:
 * once the app has quit, its service still holds the store, so it is
 * stopped first.
 */
async function seedCanonicalRuns(profile: Profile) {
  stopServices(profile.dataRoot, { timeoutMs: 30_000 });
  const storagePath = await findWorkspaceStoragePath(profile);
  const fixture = await loadDatabaseFixture();
  const persisted = await writeCanonicalRunFixtures(fixture, storagePath);
  return { fixture, storagePath, persisted };
}

/** `runId`'s row in the project's run list. */
const railRow = (launched: LaunchedApp, runId: RunId) =>
  launched.page
    .locator('.shell-project-runs run-tab')
    .filter({ has: launched.page.locator(`[data-run="${runId}"]`) });

test('a new desktop process loads waiting and orphaned histories without rewriting them', async ({
  profile,
  launch,
}) => {
  const first = await launch();
  const firstPid = await processId(first);
  await closeTexraApp(first);
  const { fixture, storagePath, persisted } = await seedCanonicalRuns(profile);

  const launched = await launch();
  expect(await processId(launched)).not.toBe(firstPid);
  // Nothing holds either after the restart: the run that waited for a
  // message reads idle, and the one cut inside its turn reads interrupted.
  for (const [runId, status] of [
    [WAITING_RUN, /Status: Idle/],
    [ORPHAN_RUN, /Status: Interrupted/],
  ] as const)
    await expect(
      railRow(launched, runId).getByRole('button', { name: status }),
    ).toBeVisible();
  // The service holds the store: its rows are read from a copy.
  const reloaded = await withStoreCopy(storagePath, (copy) =>
    inEventDatabase(fixture, copy, canonicalRows(fixture)),
  );
  expect(reloaded).toEqual(persisted);
});

test('the new task project picker restores each draft and its attachments without reopening a run', async ({
  profile,
  launch,
}) => {
  await closeTexraApp(await launch());
  await seedCanonicalRuns(profile);
  const launched = await launch();
  const { page, app } = launched;
  await dismissOnboarding(page);
  await page.locator('#shellNewTask').click();
  const hero = page.locator('new-task-hero');
  const draft = page.locator('session-composer.launch-composer textarea');
  await draft.fill('Check the figure');
  await expect(hero.getByRole('button')).toHaveCount(0);

  const pick = (path: string) =>
    app.evaluate(({ dialog }, chosen) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [chosen],
      });
    }, path);
  const figure = join(profile.workspaceRoot, 'figure.png');
  await page.screenshot({ path: figure });
  await pick(figure);
  await page.getByRole('button', { name: 'Attach', exact: true }).click();
  const attachment = page.getByRole('button', { name: 'Remove figure.png' });
  await expect(attachment).toBeVisible();
  const run = railRow(launched, WAITING_RUN).locator('[data-action="select"]');
  await run.click();
  await expect(page.locator('#activeRunName')).toHaveAttribute(
    'data-run',
    WAITING_RUN,
  );

  const other = join(profile.home, 'notes');
  mkdirSync(other);
  await pick(other);
  await page
    .getByRole('button', { name: 'Open Project Folder', exact: true })
    .click();
  await expect(page.locator('.shell-workspace-project')).toHaveText('notes');
  await dismissOnboarding(page);
  await draft.fill('Review notes');
  await hero.getByRole('button', { name: 'Switch project: notes' }).click();
  await hero.getByRole('menuitem', { name: 'project', exact: true }).click();
  await expect(draft).toHaveValue('Check the figure');
  await expect(attachment).toBeVisible();
  await hero.getByRole('button', { name: 'Switch project: project' }).click();
  const notes = hero.getByRole('menuitem', { name: 'notes', exact: true });
  await expect(notes).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('new-task-project-picker.png'),
    animations: 'disabled',
  });
  await notes.click();
  await expect(draft).toHaveValue('Review notes');
  await expect(attachment).toHaveCount(0);
  await run.click();
  await expect(page.locator('#activeRunName')).toHaveAttribute(
    'data-run',
    WAITING_RUN,
  );
});

test('the rail deletes a finished conversation at once, and it stays deleted', async ({
  profile,
  launch,
}) => {
  await closeTexraApp(await launch());
  await seedCanonicalRuns(profile);

  let currentLaunch = await launch();
  await dismissOnboarding(currentLaunch.page);
  const row = railRow(currentLaunch, WAITING_RUN);
  await expect(row).toHaveCount(1);
  const page = currentLaunch.page;
  const newTask = page.locator('#shellNewTask');
  await newTask.click();
  const launcherInput = page.locator(
    'session-composer.launch-composer textarea',
  );
  await launcherInput.fill('A previous launch draft');
  await row.locator('[data-action="select"]').click();
  await newTask.click();
  await expect(launcherInput).toHaveValue('');
  await expect(page.locator('run-conversation')).toHaveCount(0);
  await page.reload();
  await expect(
    page.locator('session-composer.launch-composer textarea'),
  ).toHaveValue('');
  await expect(page.locator('run-conversation')).toHaveCount(0);

  await row.hover();
  const rowMenu = row.locator('#run-tab-actions');
  await rowMenu.click();
  const rowItems = row.locator('wa-dropdown-item');
  await expect(rowItems).toHaveText([/Delete (task|agent)/]);
  await rowItems.click();
  await expect(row).toHaveCount(0);
  await expect(railRow(currentLaunch, ORPHAN_RUN)).toHaveCount(1);

  await closeTexraApp(currentLaunch);
  currentLaunch = await launch();
  await dismissOnboarding(currentLaunch.page);
  await expect(railRow(currentLaunch, ORPHAN_RUN)).toHaveCount(1);
  await expect(railRow(currentLaunch, WAITING_RUN)).toHaveCount(0);
  await expect(currentLaunch.page.locator('.shell-project-name')).toHaveText(
    basename(profile.workspaceRoot),
  );
  // The artifact: the relaunched rail without the deleted conversation.
  await currentLaunch.page.screenshot({
    path: test.info().outputPath('rail-after-delete.png'),
  });
});
