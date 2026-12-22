import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';

import {
  dismissOnboarding,
  expect,
  type LaunchedApp,
  showLauncher,
  test,
} from './electronApp.js';
import { ProviderFailure, serveModel, useModelAt } from './modelEndpoint.js';

/**
 * A model request that fails, as the person meets it: the retries the task
 * makes by itself count down, the failure that ends the turn says what to do,
 * and Try again goes on from the same message. The model is a local endpoint.
 */

/** Start a task on the endpoint's model. */
async function startTask(launched: LaunchedApp, instruction: string) {
  const { page } = launched;
  await dismissOnboarding(page);
  await showLauncher(launched);
  const form = page.locator('progress-app session-composer.launch-composer');
  await form.getByRole('textbox', { name: 'Instruction' }).fill(instruction);
  await form.locator('#composer-model').click();
  await form
    .getByRole('option', { name: /^DeepSeek .*Flash/ })
    .first()
    .click();
  await page.keyboard.press('Escape');
  await form.getByRole('button', { name: 'Start task' }).click();
  return page.locator('run-conversation');
}

test('counts down each retry, then says what failed and tries again', async ({
  profile,
  launch,
}) => {
  let answers = 'overloaded';
  const { server, url } = await serveModel(() => {
    if (answers === 'overloaded')
      return new ProviderFailure(503, { message: 'The server is busy' }, 3);
    if (answers === 'rejected')
      return new ProviderFailure(401, { message: 'Invalid API key' });
    return 'The proof holds.';
  });
  try {
    await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
    useModelAt(url, profile.dataRoot);
    const launched = await launch();
    const { page } = launched;
    const conversation = await startTask(launched, 'Check the proof');
    const next = conversation.locator('retry-notice');

    await expect(next).toContainText(/Retrying in \ds \(attempt 1 of 2\)/, {
      timeout: 30_000,
    });
    await expect(next).toContainText('DeepSeek could not answer (503)');
    await expect(next.getByRole('button')).toHaveCount(0);
    await page.screenshot({
      path: test.info().outputPath('retrying.png'),
      animations: 'disabled',
    });
    await expect(next).toContainText('(attempt 2 of 2)');

    const tryAgain = next.getByRole('button', { name: 'Try again' });
    await expect(tryAgain).toBeVisible({ timeout: 15_000 });
    await expect(conversation).toContainText('This is usually temporary.');
    await page.screenshot({
      path: test.info().outputPath('failed.png'),
      animations: 'disabled',
    });

    answers = 'rejected';
    await tryAgain.click();
    await expect(conversation).toContainText(
      'DeepSeek rejected the credentials (401).',
    );
    await expect(
      next.getByRole('button', { name: 'Model settings' }),
    ).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath('rejected.png'),
      animations: 'disabled',
    });

    answers = 'ready';
    await tryAgain.click();
    await expect(conversation).toContainText('The proof holds.');
    await expect(next).toBeEmpty();
    await expect(conversation.locator('user-message')).toHaveCount(1);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
