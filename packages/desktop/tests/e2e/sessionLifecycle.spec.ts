import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync } from 'node:fs';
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
  box,
  closeTexraApp,
  dismissOnboarding,
  expect,
  findWorkspaceStoragePath,
  resizeWindow,
  test,
  type LaunchedApp,
  type Profile,
} from './electronApp.js';
import { withStoreCopy } from './workspaceStorageFixture.js';

// One id per run: the aggregate's logical id is the run id, and the agent
// name the tab shows comes from the run's identity, not from the id.
const WAITING_RUN = 'a11ce1' as RunId;
const ORPHAN_RUN = 'baddad' as RunId;
const DELEGATE = 'e2ed11' as RunId;
const REVIEW = 'e2ea11' as RunId;
const CHECK = 'e2ec11' as RunId;
const UNFINISHED = 'e2ec12' as RunId;
const SEARCH = 'e2ec13' as RunId;
const CHECK_RESULT =
  'Both signs agree. ' +
  'The cross term vanishes by symmetry. '.repeat(8) +
  'The determinant is positive.';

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
      runs: yield* Effect.forEach([WAITING_RUN, ORPHAN_RUN, SEARCH], (runId) =>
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
        fixture.databaseLayer('persistent').pipe(
          Layer.provide(
            Layer.mergeAll(
              Layer.succeed(fixture.SessionWorkspace)({
                storage: storagePath,
              }),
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
            grants: { own: {}, goal: [] },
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
      // A background script delegates the review, which runs another script.
      yield* database.appendAll([
        {
          type: 'run.start',
          aggregateId: DELEGATE,
          maxCostUsd: null,
          identity: { kind: 'script', title: 'Delegate review' },
          takesFollowUps: false,
          parent: { id: WAITING_RUN, call: null },
          provenance: null,
          grants: { own: {}, goal: [] },
        },
        { type: 'run.activate', aggregateId: DELEGATE },
        {
          type: 'script.call',
          aggregateId: DELEGATE,
          stageId: 'review-stage',
          payload: {
            scriptCallId: 'delegate',
            seq: 0,
            callId: 'delegate/0',
            toolName: 'subagent',
            input: {},
            logId: 'review-card',
            section: null,
          },
        },
      ]);
      for (const id of [REVIEW, CHECK]) {
        const review = id === REVIEW;
        yield* database.appendAll([
          {
            type: 'run.start',
            aggregateId: id,
            maxCostUsd: null,
            identity: review
              ? { kind: 'agent', agent: 'agent' }
              : { kind: 'script', title: 'Check signs' },
            takesFollowUps: review,
            parent: review
              ? {
                  id: DELEGATE,
                  call: {
                    callId: 'delegate/0',
                    card: 'review-card',
                    awaited: false,
                  },
                }
              : { id: REVIEW, call: null },
            provenance: null,
            grants: { own: {}, goal: [] },
          },
          { type: 'run.activate', aggregateId: id },
          {
            type: 'run.config',
            aggregateId: id,
            config: {
              label: 'agent',
              system: '',
              tools: [],
              model: 'anthropic/claude-fable-5-2',
              instruction: review ? 'Review the derivation' : '',
              inputFiles: [],
              contextFiles: [],
              mediaFiles: [],
              skills: [],
            },
          },
        ]);
      }
      const [check] = yield* database.aggregateState([CHECK]);
      yield* database.appendAll([
        // A script that only ran Bash stays in history, not Activity.
        {
          type: 'run.start',
          aggregateId: SEARCH,
          maxCostUsd: null,
          identity: { kind: 'script', title: 'Search notes' },
          takesFollowUps: false,
          parent: { id: WAITING_RUN, call: null },
          provenance: null,
          grants: { own: {}, goal: [] },
        },
        { type: 'run.activate', aggregateId: SEARCH },
        {
          type: 'script.call',
          aggregateId: SEARCH,
          stageId: 'search',
          payload: {
            scriptCallId: 'search',
            seq: 0,
            callId: 'search/0',
            toolName: 'bash',
            input: { command: 'grep -n theorem notes.tex' },
            logId: 'search-card',
            section: null,
          },
        },
        {
          type: 'run.end',
          aggregateId: SEARCH,
          outcome: 'completed',
          output: { response: 'Found two matches.', files: [] },
        },
        // The script can finish before a job it started. This one was
        // interrupted, so its parent never received a result from it.
        {
          type: 'run.start',
          aggregateId: UNFINISHED,
          maxCostUsd: null,
          identity: { kind: 'script', title: 'Verify the eigenvalues' },
          takesFollowUps: false,
          parent: { id: CHECK, call: null },
          provenance: null,
          grants: { own: {}, goal: [] },
        },
        { type: 'run.activate', aggregateId: UNFINISHED },
        {
          type: 'run.end',
          aggregateId: CHECK,
          outcome: 'completed',
          output: { response: CHECK_RESULT, files: [] },
        },
        {
          type: 'log',
          aggregateId: REVIEW,
          level: 'info',
          messageType: 'userMessage',
          message: 'Check signs completed',
          data: {
            from: { kind: 'run', runId: CHECK, uid: check.uid },
            scriptDelivery: true,
          },
        },
        {
          type: 'run.end',
          aggregateId: REVIEW,
          outcome: 'completed',
          output: { response: 'The identity holds.', files: [] },
        },
        {
          type: 'run.end',
          aggregateId: DELEGATE,
          outcome: 'completed',
          output: { response: 'Review delegated.', files: [] },
        },
      ]);
      yield* database.appendAll(
        [REVIEW, ORPHAN_RUN].map((aggregateId) => ({
          type: 'plugin.fact' as const,
          aggregateId,
          plugin: 'goal',
          kind: 'plan',
          version: 1,
          value: { objective: 'Check the sign of each term.' },
        })),
      );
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

test('macOS window close detaches and activation reopens in the same process', async ({
  launch,
}) => {
  test.skip(
    process.platform !== 'darwin',
    'macOS keeps the process windowless',
  );

  const launched = await launch();
  const initialPage = launched.page;
  const initialPid = await processId(launched);

  const browserWindow = await launched.app.browserWindow(initialPage);
  await browserWindow.evaluate((window) => window.close());
  await expect.poll(() => launched.app.windows().length).toBe(0);

  const reopenedPagePromise = launched.app.waitForEvent('window');
  await launched.app.evaluate(({ app }) => app.emit('activate'));
  const reopenedPage = await reopenedPagePromise;
  await reopenedPage.waitForSelector('#app', { state: 'attached' });

  expect(reopenedPage).not.toBe(initialPage);
  expect(await processId(launched)).toBe(initialPid);
});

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
  // Each row shows whose model it runs on before its conversation summary.
  const waiting = railRow(launched, WAITING_RUN);
  await expect(waiting.locator('.tab-maker')).toBeVisible();
  await expect(waiting.locator('.tab-maker + .tab-title')).toBeVisible();
  await expect(railRow(launched, ORPHAN_RUN).locator('.tab-maker')).toHaveCount(
    0,
  );
  await dismissOnboarding(launched.page);
  const sidebar = launched.page.getByRole('complementary', {
    name: 'Projects and tasks',
  });
  await sidebar.getByRole('button', { name: /^Hide .*'s tasks$/ }).click();
  await expect(railRow(launched, ORPHAN_RUN)).toBeHidden();
  await expect(railRow(launched, WAITING_RUN)).toBeHidden();
  await sidebar.getByRole('button', { name: /^Show .*'s tasks$/ }).click();
  await expect(railRow(launched, ORPHAN_RUN)).toBeVisible();
  await expect(railRow(launched, WAITING_RUN)).toBeVisible();
  // The interrupted script under the review opens its ancestors on load.
  const review = railRow(launched, REVIEW);
  await expect(review).toBeVisible();
  await expect(review.locator('.tab-title')).toHaveText(
    'Review the derivation',
  );
  await expect(review.locator('.tab-expand')).toHaveCount(0);
  await railRow(launched, WAITING_RUN).locator('.tab-title').click();
  const activity = launched.page.getByRole('complementary', {
    name: 'Activity',
  });
  await launched.page.locator('#shell-activity').click();
  await expect(activity.locator('.task-name')).toHaveText([
    'Review the derivation',
    'Verify the eigenvalues',
  ]);
  await expect(
    activity.getByRole('heading', { name: 'Summary' }),
  ).toBeVisible();
  await activity.getByRole('button', { name: 'Show details' }).click();
  const summary = activity.locator('.dispatch-summary');
  await expect(summary).not.toContainText('command');
  await expect(summary).toContainText('1 completed');
  await expect(activity).toContainText('The identity holds.');
  await activity
    .getByRole('listitem', { name: /Review the derivation/ })
    .click();
  await expect(activity.locator('.plan-document')).toHaveText(
    'Check the sign of each term.',
  );
  await expect(launched.page.locator('run-conversation plan-view')).toHaveCount(
    0,
  );
  const conversation = launched.page.locator('run-conversation');
  await expect(activity.locator('.task-row')).toHaveCount(1);
  await expect(conversation).not.toContainText(CHECK_RESULT);
  await conversation.getByText('Check signs completed').click();
  await expect(conversation).toContainText(CHECK_RESULT);
  await launched.page.screenshot({
    path: test.info().outputPath('activity.png'),
    animations: 'disabled',
  });
  await expect(launched.page.locator('.ancestor-label')).toHaveText([
    'e2e-waiting',
  ]);
  await activity
    .getByRole('listitem', { name: /Verify the eigenvalues: Interrupted/ })
    .click();
  await expect(
    conversation.getByRole('button', { name: 'Resume' }),
  ).toBeVisible();
  await expect(launched.page.locator('.ancestor-label')).toHaveText([
    'agent',
    'e2e-waiting',
  ]);
  await launched.page
    .getByRole('button', { name: 'Go to agent', exact: true })
    .click();
  await expect(launched.page.locator('#activeRunName')).toHaveAttribute(
    'data-run',
    REVIEW,
  );
  await launched.page.locator('#shell-activity').click();
  await expect(activity).toBeHidden();
  await railRow(launched, ORPHAN_RUN).locator('.tab-title').click();
  await launched.page.locator('#shell-activity').click();
  await expect(activity.locator('.plan-document')).toBeVisible();
  await expect(activity.locator('background-tasks-panel')).toHaveCount(0);
  // The service holds the store: its rows are read from a copy.
  const reloaded = await withStoreCopy(storagePath, (copy) =>
    inEventDatabase(fixture, copy, canonicalRows(fixture)),
  );
  expect(reloaded).toEqual(persisted);
});

test('Activity separates outputs from sources and opens the selected file', async ({
  profile,
  launch,
}) => {
  await closeTexraApp(await launch());
  const { fixture, storagePath } = await seedCanonicalRuns(profile);
  copyFileSync(
    new URL('../../../../docs/public/examples/draft.pdf', import.meta.url),
    join(profile.workspaceRoot, 'appendix.pdf'),
  );
  const calls = [
    ['read_file', 'references.bib'],
    ['write_file', 'derivation.tex'],
    ['edit_file', 'derivation.tex'],
    ['write_file', 'measurements.csv'],
    ['write_file', 'figure.svg'],
    ['write_file', 'scratch.md'],
    ['write_file', 'report.pdf'],
    ['write_file', 'appendix.pdf'],
    ['write_file', 'failed.tex'],
  ];
  await inEventDatabase(
    fixture,
    storagePath,
    Effect.flatMap(fixture.Database, (db) =>
      db.appendAll([
        {
          type: 'run.position',
          aggregateId: WAITING_RUN,
          payload: { at: 'turn.begin', turn: 1 },
        },
        {
          type: 'log',
          aggregateId: WAITING_RUN,
          level: 'info',
          messageType: 'webSearch',
          message: 'Search',
          data: { query: 'Spectral theorem' },
        },
        ...calls.flatMap(([toolName, path], seq) => {
          const callId = `prepare/${seq}`;
          return [
            {
              type: 'script.call' as const,
              aggregateId: WAITING_RUN,
              stageId: 'prepare',
              payload: {
                scriptCallId: 'prepare',
                seq,
                callId,
                toolName,
                input: { path, old_str: 'x', new_str: 'y' },
                logId: callId,
                section: null,
              },
            },
            {
              type: 'tool.result' as const,
              aggregateId: WAITING_RUN,
              payload: {
                responseId: '6747733a-fbb9-4cca-9e52-cafa1fec90cb',
                callId,
                logId: callId,
                attachments: [],
                result:
                  path === 'failed.tex'
                    ? { status: 'error' as const, error: 'Write failed' }
                    : { status: 'executed' as const, output: 'ok' },
              },
            },
          ];
        }),
        {
          type: 'tool.start',
          aggregateId: WAITING_RUN,
          logId: 'patch',
          toolName: 'codex_patch',
          input: {},
          card: {
            title: 'Codex Files',
            sections: [
              {
                kind: 'fileList',
                label: 'Files:',
                files: [
                  { path: 'scratch.md', note: 'delete' },
                  { path: 'notes.md', note: 'add' },
                  { path: 'plot.py', note: 'update' },
                ],
              },
            ],
          },
        },
        {
          type: 'tool.end',
          aggregateId: WAITING_RUN,
          logId: 'patch',
          status: 'completed',
        },
        {
          type: 'run.position',
          aggregateId: WAITING_RUN,
          payload: { at: 'waiting', turn: 1 },
        },
      ]),
    ),
  );
  const launched = await launch();
  const { page } = launched;
  await dismissOnboarding(page);
  await railRow(launched, WAITING_RUN).locator('.tab-title').click();
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const activity = page.getByRole('complementary', { name: 'Activity' });
  const outputs = activity.getByRole('region', { name: 'Outputs' });
  const sources = activity.getByRole('region', { name: 'Sources' });
  await expect(
    sources.getByRole('button', { name: 'Open references.bib' }),
  ).toBeVisible();
  await expect(sources).toContainText('Spectral theorem');
  await expect(outputs.locator('.file-link')).toHaveCount(6);
  await expect(outputs).not.toContainText('scratch.md');
  await expect(
    outputs.getByRole('button', { name: 'Open notes.md' }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('activity-summary.png'),
    animations: 'disabled',
  });
  await resizeWindow(launched, 960, 640);
  await expect(activity).toHaveCSS('position', 'absolute');
  await outputs.getByRole('button', { name: 'Show 1 more' }).click();
  await expect(outputs.locator('.file-link')).toHaveCount(7);
  await expect(outputs).not.toContainText('failed.tex');
  await expect(
    outputs.getByRole('button', { name: 'Open plot.py' }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('activity-narrow.png'),
    animations: 'disabled',
  });
  await outputs
    .getByRole('button', { name: 'Open appendix.pdf' })
    .press('Enter');
  await expect(page.locator('.shell-dock-tab[data-kind="pdf"]')).toContainText(
    'appendix.pdf',
  );
  await activity.getByRole('button', { name: 'Close activity' }).click();
  await expect(activity).toBeHidden();
});

test('a sent image opens from its stored bytes in a lightbox', async ({
  profile,
  launch,
}) => {
  await closeTexraApp(await launch());
  const { fixture, storagePath } = await seedCanonicalRuns(profile);
  const base64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZrX8AAAAASUVORK5CYII=';
  const digest = createHash('sha256')
    .update(JSON.stringify(base64))
    .digest('hex');
  await inEventDatabase(
    fixture,
    storagePath,
    Effect.flatMap(fixture.Database, (db) =>
      db.appendAll([
        {
          type: 'log',
          aggregateId: WAITING_RUN,
          level: 'info',
          message: 'Check [Image #1]',
          messageType: 'userMessage',
          data: {
            media: [
              {
                name: 'pasted_1700000000000_abc123.png',
                reference: '[Image #1]',
                mimeType: 'image/png',
                digest,
              },
            ],
          },
          blobs: [{ digest, text: base64 }],
        },
      ]),
    ),
  );

  const launched = await launch();
  const { page } = launched;
  await dismissOnboarding(page);
  await railRow(launched, WAITING_RUN).locator('.tab-title').click();
  const message = page.locator('user-message').filter({
    hasText: 'Check [Image #1]',
  });
  const thumbnail = message.getByRole('img', { name: '[Image #1]' });
  await expect(thumbnail).toHaveAttribute(
    'src',
    `data:image/png;base64,${base64}`,
  );
  await thumbnail.click();
  await expect(message.locator('wa-lightbox')).toHaveAttribute('open', '');
  await page.screenshot({
    path: test.info().outputPath('sent-image-lightbox.png'),
    animations: 'disabled',
  });
});

test('a fork omits the plan when its latest version is unreadable', async ({
  profile,
  launch,
}) => {
  await closeTexraApp(await launch());
  const { fixture, storagePath } = await seedCanonicalRuns(profile);
  const plan = {
    type: 'plugin.fact' as const,
    aggregateId: WAITING_RUN,
    plugin: 'goal',
    kind: 'plan',
  };
  await inEventDatabase(
    fixture,
    storagePath,
    Effect.flatMap(fixture.Database, (db) =>
      db.appendAll([
        { ...plan, version: 1, value: { objective: 'Check the old bound.' } },
        { ...plan, version: 2, value: { objective: 'Check the new bound.' } },
        {
          type: 'run.position',
          aggregateId: WAITING_RUN,
          payload: { at: 'waiting', turn: 1 },
        },
      ]),
    ),
  );

  const launched = await launch();
  const { page } = launched;
  await dismissOnboarding(page);
  await railRow(launched, WAITING_RUN).locator('.tab-title').click();
  await page.getByRole('button', { name: 'Task actions', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Fork', exact: true }).click();
  await expect(
    page.getByText('Forked from e2e-waiting (step 8).', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  const activity = page.getByRole('complementary', { name: 'Activity' });
  await expect(
    activity.getByText('No activity yet.', { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('fork-plan.png'),
    animations: 'disabled',
  });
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
  // The accessible name must not expand the icon into a second file name.
  const removeSize = await attachment.boundingBox();
  expect(removeSize?.width).toBeLessThanOrEqual((removeSize?.height ?? 0) + 2);
  const pasted = 'pasted_1700000000000_abc123.png';
  const image = join(profile.workspaceRoot, pasted);
  await page.screenshot({ path: image });
  await pick(image);
  await page.getByRole('button', { name: 'Attach', exact: true }).click();
  const files = page.getByRole('list', { name: 'Attached files' });
  await expect(files.locator('.name')).toHaveText(['figure.png', 'Image 1']);
  await page.screenshot({
    path: test.info().outputPath('attachment-chips.png'),
    animations: 'disabled',
  });
  await files.getByRole('button', { name: 'Remove ' + pasted }).click();
  await expect(files.locator('.name')).toHaveText(['figure.png']);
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

  // A task header's menu must open real actions, including after restoring
  // history. Verify both pointer activation and Escape/focus recovery.
  await row.locator('[data-action="select"]').click();
  const taskActions = currentLaunch.page.getByRole('button', {
    name: 'Task actions',
    exact: true,
  });
  await taskActions.click();
  const headerItems = page.locator('run-header wa-dropdown-item');
  const diagnostics = headerItems.filter({ hasText: 'Copy diagnostics' });
  await expect(diagnostics).toBeVisible();
  await expect(headerItems.filter({ hasText: /Rename/ })).toHaveCount(0);
  const menuGeometry = await currentLaunch.page
    .locator('run-header wa-dropdown-item')
    .evaluateAll((items) =>
      items
        .filter((item) => item.querySelector('[slot="icon"]'))
        .map((item) => ({
          labelX:
            item.shadowRoot?.querySelector('#label')?.getBoundingClientRect()
              .x ?? Number.NaN,
          iconWidth:
            item.querySelector('[slot="icon"]')?.getBoundingClientRect()
              .width ?? Number.NaN,
        })),
    );
  expect(menuGeometry.length).toBeGreaterThan(1);
  for (const key of ['labelX', 'iconWidth'] as const) {
    const values = menuGeometry.map((item) => item[key]);
    expect(Math.max(...values) - Math.min(...values)).toBeLessThan(1);
  }
  await currentLaunch.page.screenshot({
    path: test.info().outputPath('task-actions-menu.png'),
    animations: 'disabled',
  });
  await currentLaunch.page.keyboard.press('Escape');
  await expect(diagnostics).toBeHidden();
  await taskActions.press('Enter');
  await expect(diagnostics).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(diagnostics).toBeHidden();

  const title = row.locator('[data-action="select"]');
  await title.press('F2');
  await expect(row.getByRole('textbox')).toHaveCount(0);
  await title.dblclick();
  await expect(row.getByRole('textbox')).toHaveCount(0);

  // The project and task menus occupy the same action column.
  await row.hover();
  const rowMenu = row.locator('#run-tab-actions');
  const centers = await Promise.all([
    box(currentLaunch.page.locator('#shellProjectAdd')),
    box(
      currentLaunch.page
        .locator('.shell-project-menu [slot="trigger"]')
        .first(),
    ),
    box(rowMenu),
  ]);
  const centerX = centers.map((found) => found.x + found.width / 2);
  expect(Math.max(...centerX) - Math.min(...centerX)).toBeLessThan(1);
  // A task's provider icon starts where its project's name does.
  const makerBox = await box(row.locator('.tab-maker'));
  const nameBox = await box(page.locator('.shell-project-name').first());
  expect(Math.abs(makerBox.x - nameBox.x)).toBeLessThan(1);
  await currentLaunch.page.screenshot({
    path: test.info().outputPath('rail-row-hover.png'),
    animations: 'disabled',
  });
  await rowMenu.click();
  const rowItems = row.locator('wa-dropdown-item');
  await expect(rowItems).toHaveText([/Delete (task|agent)/]);
  await rowItems.click();
  await expect(row).toHaveCount(0);
  await expect(railRow(currentLaunch, ORPHAN_RUN)).toHaveCount(1);

  const project = page.locator('.shell-project-row');
  await project.press('F2');
  await expect(
    page.getByRole('textbox', { name: 'Project display name' }),
  ).toHaveCount(0);
  await project.dblclick();
  await expect(project).toHaveText(basename(profile.workspaceRoot));
  await expect(page.locator('.shell-project-row + wa-tooltip')).toHaveText(
    profile.workspaceRoot,
  );
  const projectMenu = page.locator('.shell-project-menu');
  await projectMenu.locator('[slot="trigger"]').click();
  await expect(projectMenu.locator('wa-dropdown-item')).toHaveText([
    'New task',
    'Close project',
  ]);
  await page.screenshot({
    path: test.info().outputPath('project-actions.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');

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
