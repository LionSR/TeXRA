import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';

import {
  dismissOnboarding,
  expect,
  showLauncher,
  test,
} from './electronApp.js';
import { serveModel, useModelAt } from './modelEndpoint.js';

const LONG =
  'Write up the proof. Give the base cases n = 1 and n = 2 first, then the induction step, and say where each hypothesis of the lemma is used.';

/**
 * What to do next, as a person meets it: the steps under a finished answer,
 * one press to send one. The model is a local endpoint.
 */
test('offers the next steps, and sends the one chosen', async ({
  profile,
  launch,
}) => {
  const suggestionsAsked: string[] = [];
  const { server, url } = await serveModel(
    (request) => {
      const text = JSON.stringify(request.input);
      if (text.includes('Offer the user what to do next')) {
        suggestionsAsked.push(text);
        return `Check the case n = 2.\n${LONG}`;
      }
      if (text.includes('Map this project')) return 'Mapped.';
      return text.includes('Write up') ? 'Written.' : 'The proof holds.';
    },
    { input_tokens: 900, output_tokens: 20, total_tokens: 920 },
  );
  try {
    await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
    useModelAt(url, profile.dataRoot);
    const launched = await launch();
    const { page } = launched;
    await dismissOnboarding(page);
    await showLauncher(launched);
    const form = page.locator('progress-app session-composer.launch-composer');
    await form
      .getByRole('textbox', { name: 'Instruction' })
      .fill('Check the proof');
    await form.locator('#composer-model').click();
    await form
      .getByRole('option', { name: /^DeepSeek .*Flash/ })
      .first()
      .click();
    await page.keyboard.press('Escape');
    await form.getByRole('button', { name: 'Start task' }).click();

    const conversation = page.locator('run-conversation');
    const field = conversation.getByRole('textbox', {
      name: 'Follow-up message',
    });
    const steps = conversation.getByRole('list', { name: 'Next steps' });
    const offered = steps.getByRole('button', { name: LONG });
    await expect(offered).toBeVisible({ timeout: 30_000 });
    await page.screenshot({
      path: test.info().outputPath('next-steps.png'),
      animations: 'disabled',
    });
    // The arrows step through them in the field, and past the last to empty.
    await field.press('ArrowDown');
    await expect(field).toHaveValue('Check the case n = 2.');
    await field.press('ArrowDown');
    await expect(field).toHaveValue(LONG);
    await field.press('ArrowDown');
    await expect(field).toHaveValue('');
    // The pencil only fills the draft, after what the person wrote.
    await field.fill('First,');
    await steps
      .getByRole('button', { name: 'Edit before sending' })
      .first()
      .click();
    await expect(field).toHaveValue('First,\n\nCheck the case n = 2.');
    await expect(conversation.locator('user-message')).toHaveCount(1);

    // One press sends the step, and what the person wrote stays theirs.
    await offered.click();
    await expect(conversation).toContainText('Written.');
    await expect(conversation.locator('user-message')).toHaveCount(2);
    await expect(conversation.locator('user-message').last()).toContainText(
      LONG,
    );
    await expect(field).toHaveValue('First,\n\nCheck the case n = 2.');
    await expect.poll(() => suggestionsAsked.length).toBe(2);

    // Enter sends the step the field shows.
    await expect(offered).toBeVisible();
    await field.fill('');
    await field.press('ArrowDown');
    await field.press('Enter');
    await expect(conversation.locator('user-message')).toHaveCount(3);
    await expect(field).toHaveValue('');
    // The model decides what to offer next from what became of its offers.
    expect(suggestionsAsked[0]).not.toContain('You offered');
    expect(suggestionsAsked[1]).toMatch(
      /You offered .*Check the case n = 2\..*They sent .*Write up the proof\./,
    );

    // A new task offers the step recommended in the last one, which goes on
    // there, and one that needs no earlier task.
    await expect(offered).toBeVisible();
    await showLauncher(launched);
    const starts = form.getByRole('list', { name: 'Next steps' });
    await page.screenshot({
      path: test.info().outputPath('new-task-steps.png'),
      animations: 'disabled',
    });
    await starts.getByRole('button', { name: 'Check the case n = 2.' }).click();
    await expect(conversation.locator('user-message')).toHaveCount(4);
    await showLauncher(launched);
    await starts.getByRole('button', { name: /^Map this project/ }).click();
    await expect(conversation).toContainText('Mapped.');
    await expect(conversation.locator('user-message')).toHaveCount(1);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
