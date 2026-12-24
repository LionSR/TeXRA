import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';

import {
  dismissOnboarding,
  expect,
  showLauncher,
  test,
} from './electronApp.js';
import { serveModel, useModelAt } from './modelEndpoint.js';

/**
 * An agent's scratch directory, as a person who reviews every edit meets it:
 * its working files go to the directory its instructions name without a
 * question, a file of the project still asks, and deleting the task deletes
 * the directory. The model is a local endpoint; the app, its service, the
 * script sandbox and the run history are the real ones.
 */

const CHECK = 'print(all(n * n + n + 41 for n in range(40)))\n';
const RESULT = 'The bound holds for n < 40.\n';

test('an agent keeps its working files in a directory that goes with the task', async ({
  profile,
  launch,
}) => {
  let scratch = '';
  let listed = '';
  const { server, url } = await serveModel((request) => {
    // The request that titles the task offers no tools.
    if (!request.tools?.length) return 'Check the bound';
    const results = request.input.filter(
      ({ type }) => type === 'function_call_output',
    );
    if (results.length > 0) {
      listed = JSON.stringify(results.at(-1)?.output);
      return 'The bound holds.';
    }
    const text = (request.instructions ?? '') + JSON.stringify(request.input);
    scratch =
      /<scratch_directory path=\\?"([^"\\]+)/.exec(text)?.[1] ??
      'no scratch directory';
    return {
      title: 'Check the bound',
      code: `await tools.write_file({ path: ${JSON.stringify(join(scratch, 'bound-check', 'check.py'))}, content: ${JSON.stringify(CHECK)} });
await tools.write_file({ path: 'result.md', content: ${JSON.stringify(RESULT)} });
return await tools.executions({ path: '/executions/current/files' });`,
    };
  });
  try {
    await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
    useModelAt(url, profile.dataRoot);
    const config = join(
      profile.dataRoot,
      'v1',
      'global-storage',
      'config.json',
    );
    writeFileSync(
      config,
      JSON.stringify({
        ...JSON.parse(readFileSync(config, 'utf8')),
        'texra.approvalPolicy': 'ask',
      }),
    );
    const launched = await launch();
    const { page } = launched;
    await dismissOnboarding(page);
    await showLauncher(launched);
    const form = page.locator('progress-app session-composer.launch-composer');
    await form
      .getByRole('textbox', { name: 'Instruction' })
      .fill('Check the bound');
    await form.locator('#composer-model').click();
    await form
      .getByRole('option', { name: /^DeepSeek .*Flash/ })
      .first()
      .click();
    await page.keyboard.press('Escape');
    await form.getByRole('button', { name: 'Start task' }).click();

    // The first question is about the project's file: the working file is
    // written already, and nobody was asked.
    const question = page.locator('tool-edit-request-panel');
    await expect(question).toContainText('result.md');
    const check = join(scratch, 'bound-check', 'check.py');
    expect(readFileSync(check, 'utf8')).toBe(CHECK);
    const result = join(profile.workspaceRoot, 'result.md');
    expect(existsSync(result)).toBe(false);
    await page.screenshot({
      path: test.info().outputPath('only-the-project-file-asks.png'),
      animations: 'disabled',
    });
    await question
      .getByRole('button', { name: /^Approve/ })
      .first()
      .click();
    await expect(page.locator('run-conversation')).toContainText(
      'The bound holds.',
    );
    expect(readFileSync(result, 'utf8')).toBe(RESULT);
    // The run lists the file among those it made.
    expect(listed).toContain('scratch/bound-check/check.py');

    // Activity shows the task's result, not its working files.
    await page.getByRole('button', { name: 'Activity', exact: true }).click();
    const activity = page.getByRole('complementary', { name: 'Activity' });
    await expect(activity.getByRole('region', { name: 'Outputs' })).toHaveText(
      /result\.md/,
    );
    await page.screenshot({
      path: test.info().outputPath('activity-lists-the-result.png'),
      animations: 'disabled',
    });
    await expect(activity).not.toContainText('check.py');

    // Deleting the task takes its working files, and leaves the project's.
    await page
      .locator('run-header')
      .getByRole('button', { name: 'Stop' })
      .click();
    const row = page.locator('.shell-project-runs run-tab').first();
    await row.hover();
    await row.locator('#run-tab-actions').click();
    await row
      .locator('wa-dropdown-item')
      .filter({ hasText: 'Delete task' })
      .click();
    await expect(row).toHaveCount(0);
    await expect.poll(() => existsSync(scratch)).toBe(false);
    expect(readFileSync(result, 'utf8')).toBe(RESULT);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
