import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';

import {
  dismissOnboarding,
  expect,
  showLauncher,
  test,
} from './electronApp.js';
import { serveModel, useModelAt } from './modelEndpoint.js';

const page = (title: string, body: string) =>
  `\`\`\`html live\n<title>${title}</title>\n${body}\n\`\`\``;

const FIRST = page(
  'Where it stands',
  `<style>body { height: 100vh; padding: 5vh; }</style>
<h1>One step is left</h1>
<p id="bound">The error is at most 1/m.</p>
<button>Try m = 12</button>
<label>Largest m <input id="most"></label>
<script>
  tell({ m: 3 });
  document.querySelector('button').addEventListener('click', () => reply('Try m = 12.'));
</script>`,
);
const SECOND = page(
  'With m = 12',
  `<h1>It holds for m = 12</h1>
<p id="count"></p>
<script>document.getElementById('count').textContent = [1, 2, 3].filter((k) => k > 1).length + ' cases left';</script>`,
);

/**
 * An answer that is one page is the window: it stands in the conversation's
 * place, drawn as it is written, while the run works on. A click in it is the
 * person's answer, and what they point at goes with the few words they type. The model is a local
 * endpoint. The offscreen window hands a page's frame no mouse, so a key
 * presses its button and an event stands in for the pointer.
 */
test('gives the window to an answer that is one page', async ({
  profile,
  launch,
}) => {
  const { promise: thought, resolve: startToAnswer } =
    Promise.withResolvers<void>();
  const { promise: written, resolve: finishTheAnswer } =
    Promise.withResolvers<void>();
  // Cut inside the script's own `=>`.
  const cut = SECOND.indexOf('=> k') + 1;
  async function* secondAsWritten() {
    await thought;
    yield SECOND.slice(0, cut);
    await written;
    yield SECOND.slice(cut);
  }
  const { server, url } = await serveModel((request) => {
    const text = JSON.stringify(request.input);
    if (text.includes('Offer the user what to do next')) return 'Go on.';
    if (text.includes('Thank you')) return 'You are welcome.';
    if (text.includes('Try m = 12.')) return secondAsWritten();
    return FIRST;
  });
  try {
    await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
    useModelAt(url, profile.dataRoot);
    const launched = await launch();
    const { page: app } = launched;
    await dismissOnboarding(app);
    await showLauncher(launched);
    const form = app.locator('progress-app session-composer.launch-composer');
    await form
      .getByRole('textbox', { name: 'Instruction' })
      .fill('Where does it stand?');
    await form.locator('#composer-model').click();
    await form
      .getByRole('option', { name: /^DeepSeek .*Flash/ })
      .first()
      .click();
    await app.keyboard.press('Escape');
    await form.getByRole('button', { name: 'Start task' }).click();

    const conversation = app.locator('run-conversation');
    const view = conversation.locator('live-view[fills]');
    const shown = view.frameLocator('iframe');
    const field = conversation.getByRole('textbox', {
      name: 'Follow-up message',
    });
    const said = conversation.locator('user-message');
    await expect(shown.getByText('One step is left')).toBeVisible({
      timeout: 30_000,
    });
    await expect(conversation.locator('stage-list')).toHaveCount(0);
    const pane = await conversation.boundingBox();
    const frame = await view.locator('iframe').boundingBox();
    expect(frame?.width).toBe(pane?.width);
    expect(frame?.height).toBeGreaterThan(0.85 * (pane?.height ?? 0));

    // What lies under the pointer goes with the few words typed about it, and
    // the space between says nothing.
    await shown.locator('h1').dispatchEvent('pointermove');
    await expect(conversation.locator('.pointing')).toHaveText(
      'One step is left',
    );
    await shown.locator('body').dispatchEvent('pointermove');
    await expect(conversation.locator('.pointing')).toHaveCount(0);
    await shown.locator('#bound').dispatchEvent('pointermove');
    await expect(conversation.locator('.pointing')).toHaveText(
      'The error is at most 1/m.',
    );
    await field.fill('why?');
    await app.screenshot({
      path: test.info().outputPath('page-window.png'),
      animations: 'disabled',
    });

    // A click on what the page offers is sent as it is. The draft stays the
    // person's, and the page stands until the next answer does, as they left
    // it.
    await shown.getByLabel('Largest m').fill('40');
    await shown.getByRole('button', { name: 'Try m = 12' }).press('Enter');
    await conversation
      .getByRole('button', { name: 'Show the conversation' })
      .click();
    await expect(said.last()).toContainText(
      'Try m = 12.\n\n[Pages used: `Where it stands` `{"m":3}`]',
    );
    await expect(field).toHaveValue('why?');
    await conversation.getByRole('button', { name: 'Show the page' }).click();
    await expect(shown.getByText('One step is left')).toBeVisible();
    await expect(shown.getByLabel('Largest m')).toHaveValue('40');
    startToAnswer();
    await expect(shown.getByText('It holds for m = 12')).toBeVisible();
    await expect(shown.locator('#count')).toHaveText('');
    finishTheAnswer();
    await expect(shown.locator('#count')).toHaveText('2 cases left');

    // An answer in words brings the conversation back.
    await field.fill('Thank you');
    await shown.getByText('It holds').dispatchEvent('pointermove');
    await expect(conversation.locator('.pointing')).toHaveText(
      'It holds for m = 12',
    );
    await field.press('Enter');
    await expect(conversation).toContainText('You are welcome.');
    await expect(view).toHaveCount(0);
    await expect(said.last()).toContainText(
      'Thank you\n\n[Pages used: `With m = 12`, pointing at `It holds for m = 12`]',
    );
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
