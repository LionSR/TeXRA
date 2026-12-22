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
 * What a person may send next, as they meet it: the messages under a finished
 * answer fill the draft and send nothing. The model is a local endpoint.
 */
test('offers the next message, which fills the draft and is not sent', async ({
  profile,
  launch,
}) => {
  const suggestionsAsked: string[] = [];
  const { server, url } = await serveModel(
    (request) => {
      const text = JSON.stringify(request.input);
      if (text.includes('Predict what the user will send next')) {
        suggestionsAsked.push(text);
        return `Check the case n = 2.\n${LONG}`;
      }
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
    const offered = conversation.getByRole('button', {
      name: LONG,
    });
    await expect(offered).toBeVisible({ timeout: 30_000 });
    await page.screenshot({
      path: test.info().outputPath('suggested-messages.png'),
      animations: 'disabled',
    });
    // A long message is cut to its line, and shown whole on hover.
    await offered.hover();
    await expect(
      conversation.locator('wa-tooltip', { hasText: LONG }),
    ).toHaveJSProperty('open', true);
    await field.focus();
    await field.press('Tab');
    await expect(field).toHaveValue('Check the case n = 2.');
    await field.fill('');
    await offered.click();
    await expect(field).toHaveValue(LONG);
    await expect(conversation.locator('user-message')).toHaveCount(1);

    await field.press('Enter');
    await expect(conversation).toContainText('Written.');
    await expect.poll(() => suggestionsAsked.length).toBe(2);
    // One that was not sent is still there, also behind a draft, which keeps
    // what the person wrote.
    await field.fill('First,');
    await conversation
      .getByRole('button', { name: 'Suggested messages' })
      .click();
    await page.screenshot({
      path: test.info().outputPath('unsent-suggestions.png'),
      animations: 'disabled',
    });
    await conversation
      .getByRole('menuitem', { name: 'Check the case n = 2.' })
      .click();
    await expect(field).toHaveValue('First,\n\nCheck the case n = 2.');
    // The model decides what to offer next from what became of its offers.
    expect(suggestionsAsked[0]).not.toContain('You offered');
    expect(suggestionsAsked[1]).toMatch(
      /You offered .*Check the case n = 2\..*They sent .*Write up the proof\./,
    );
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
