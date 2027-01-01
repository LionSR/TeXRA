import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';

import { dismissOnboarding, expect, test } from './electronApp.js';
import {
  type ResponsesRequest,
  serveModel,
  startTask,
  useModelAt,
} from './modelEndpoint.js';

const HASTY = 'do that agian for the second one';
const MEANT = 'Repeat the induction check for Lemma 2 in main.tex.';

/**
 * A hasty follow-up, polished over the conversation it answers: the model
 * reads the same request as the turn before, and what it writes waits in the
 * composer for the person to send. The model is a local endpoint.
 */
test('polishes a follow-up over its conversation, and sends nothing', async ({
  profile,
  launch,
}) => {
  const turns: ResponsesRequest[] = [];
  const rewrites: ResponsesRequest[] = [];
  const { server, url } = await serveModel(
    (request) => {
      const text = JSON.stringify(request.input);
      if (text.includes('Offer the user what to do next')) return 'NONE';
      if (text.includes('Rewrite the draft below')) {
        rewrites.push(request);
        return MEANT;
      }
      // The title's request carries no tools.
      if (request.tools?.length) turns.push(request);
      return 'Lemma 1 holds by induction. Lemma 2 is still open.';
    },
    { input_tokens: 900, output_tokens: 20, total_tokens: 920 },
  );
  try {
    await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
    useModelAt(url, profile.dataRoot);
    const launched = await launch();
    const { page } = launched;
    await dismissOnboarding(page);
    const conversation = await startTask(launched, 'Check the lemmas');
    await expect(conversation).toContainText('Lemma 1 holds', {
      timeout: 30_000,
    });

    const field = conversation.getByRole('textbox', {
      name: 'Follow-up message',
    });
    await field.fill(HASTY);
    await conversation.getByRole('button', { name: 'Polish' }).click();
    await expect(field).toHaveValue(MEANT);
    await page.screenshot({
      path: test.info().outputPath('polished-draft.png'),
      animations: 'disabled',
    });
    await expect(conversation.locator('user-message')).toHaveCount(1);

    // What the provider caches of the turn's request starts this one.
    const [turn] = turns;
    const [rewrite] = rewrites;
    expect(rewrite?.instructions).toBe(turn?.instructions);
    expect(rewrite?.tools).toEqual(turn?.tools);
    expect(rewrite?.input.slice(0, turn?.input.length)).toEqual(turn?.input);
    expect(JSON.stringify(rewrite?.input.at(-1))).toContain(HASTY);

    // The person sends it, and the conversation never held the rewrite.
    await field.press('Enter');
    await expect(conversation.locator('user-message')).toHaveCount(2);
    await expect(conversation.locator('user-message').last()).toContainText(
      MEANT,
    );
    await expect.poll(() => turns.length).toBe(2);
    const sent = JSON.stringify(turns[1]?.input);
    expect(sent).toContain(MEANT);
    expect(sent).not.toContain(HASTY);
    expect(sent).not.toContain('Rewrite the draft below');
  } finally {
    server.close();
    server.closeAllConnections();
  }
});
