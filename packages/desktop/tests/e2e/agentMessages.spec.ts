import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';

import {
  dismissOnboarding,
  expect,
  showLauncher,
  test,
} from './electronApp.js';

/**
 * Agents that message each other, as a person follows it: every agent a task
 * starts has a name of its own, a message waiting for one says who sent it,
 * and both ends of a delivered message show it. The model is a local endpoint
 * that answers each agent from a script; the app, its service, the script
 * sandbox and the run history are the real ones.
 */

const MESSAGE = 'The bound in step 2 needs n > 2.';
const FAN_OUT = `const [bound] = await Promise.all([
  subagent('Check the upper bound', { system: 'You check bounds.', tools: ['executions'] }),
  subagent('Review Lemma 3', { system: 'You review.', label: 'reviewer' }),
  subagent('Review Lemma 4', { system: 'You review.', label: 'reviewer' }),
]);
return bound.response;`;
const TELL_REVIEWER = `const { output } = await tools.executions({ path: '/executions', action: 'view' });
const reviewer = output.split('\\n').find((line) => line.includes('  reviewer  '));
return await tools.executions({
  path: '/executions/' + reviewer.split(' ')[0],
  action: 'send',
  message: ${JSON.stringify(MESSAGE)},
});`;
const LOOK_BACK = `return await tools.executions({
  path: '/executions',
  action: 'query',
  sql: "SELECT s.name AS sender, r.name AS recipient, m.status, m.text FROM messages m JOIN runs s ON s.id = m.sender_id JOIN runs r ON r.id = m.recipient_id WHERE m.kind = 'message'",
});`;

interface ResponsesRequest {
  readonly model: string;
  readonly instructions?: string;
  readonly tools?: readonly unknown[];
  readonly input: readonly {
    readonly type?: string;
    readonly output?: unknown;
  }[];
}

/** What the endpoint answers: text, or one call of the `script` tool. */
type Answer = string | { readonly title: string; readonly code: string };

/** The reply stream of the Responses API for one answer. */
function responseStream(id: number, model: string, answer: Answer): string {
  const item =
    typeof answer === 'string'
      ? {
          type: 'message',
          id: `msg_${id}`,
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: answer, annotations: [] }],
        }
      : {
          type: 'function_call',
          id: `fc_${id}`,
          call_id: `call_${id}`,
          status: 'completed',
          name: 'script',
          arguments: JSON.stringify(answer),
        };
  const response = {
    id: `resp_${id}`,
    object: 'response',
    model,
    status: 'completed',
    output: [item],
    usage: null,
  };
  return [
    {
      type: 'response.created',
      response: { ...response, status: 'in_progress', output: [] },
    },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ]
    .map(
      (frame, sequence_number) =>
        `data: ${JSON.stringify({ ...frame, sequence_number })}\n\n`,
    )
    .join('');
}

/** Serve `answer` as a model endpoint on a local port. */
async function serveModel(
  answer: (request: ResponsesRequest) => Answer | Promise<Answer>,
): Promise<{ readonly server: Server; readonly url: string }> {
  let served = 0;
  const server = createServer(async (request, reply) => {
    if (request.method !== 'POST') {
      reply.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body: ResponsesRequest = JSON.parse(
      Buffer.concat(chunks).toString('utf8'),
    );
    const stream = responseStream(++served, body.model, await answer(body));
    reply.writeHead(200, { 'content-type': 'text/event-stream' }).end(stream);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  // cast: a server listening on a TCP port has an address record.
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

test('names the agents of a task and shows their messages at both ends', async ({
  profile,
  launch,
}) => {
  test.setTimeout(120_000);
  const release = Promise.withResolvers<void>();
  let lookedBack = '';
  const { server, url } = await serveModel(async (request) => {
    const text = JSON.stringify(request.input) + (request.instructions ?? '');
    const results = request.input.filter(
      ({ type }) => type === 'function_call_output',
    );
    if (text.includes('Check the proof')) {
      // The request that titles the task offers no tools.
      if (!request.tools?.length) return 'Check the proof';
      if (results.length === 0) return { title: 'Check lemmas', code: FAN_OUT };
      if (results.length === 1) return { title: 'Look back', code: LOOK_BACK };
      lookedBack = JSON.stringify(results.at(-1)?.output);
      return 'The proof holds for n > 2.';
    }
    if (text.includes('You check bounds.'))
      return results.length === 0
        ? { title: 'Tell the reviewer', code: TELL_REVIEWER }
        : 'The upper bound holds for n > 2.';
    if (text.includes(MESSAGE)) return 'Reviewed with n > 2.';
    // Both reviews stay open until the test has read the waiting message.
    await release.promise;
    return 'Reviewed.';
  });
  try {
    await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
    const store = new DatabaseSync(
      join(profile.dataRoot, 'v1', 'global-storage', 'texra.db'),
    );
    store
      .prepare(
        "INSERT INTO current_value (family, key, value, at) VALUES ('app-state', 'texra.endpoint.deepseek.openai-responses', ?, 0)",
      )
      .run(JSON.stringify(url));
    store.close();
    // A saved key: the service resumes an agent for its messages with it.
    const secrets = join(profile.dataRoot, 'secrets');
    mkdirSync(secrets, { recursive: true, mode: 0o700 });
    writeFileSync(join(secrets, 'apiKey.deepseek'), 'sk-e2e', { mode: 0o600 });
    const launched = await launch();
    const { page } = launched;
    const screenshot = (name: string) =>
      page.screenshot({
        path: test.info().outputPath(`${name}.png`),
        animations: 'disabled',
      });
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

    // Every agent has a name of its own: the label it was launched with, made
    // distinct, or one it was given. The two reviews start at once, so either
    // can be the first to take the label.
    const task = page.locator('.shell-project-runs run-tab').first();
    const conversation = page.locator('run-conversation');
    const activity = page.getByRole('complementary', { name: 'Activity' });
    await page.locator('#shell-activity').click();
    const reviewer = activity.getByRole('listitem', {
      name: /^Open reviewer · Review Lemma [34]/,
    });
    await expect(reviewer.locator('.task-queued')).toHaveText('queued 1');
    await expect(
      activity.getByRole('listitem', {
        name: /^Open reviewer 2 · Review Lemma [34]/,
      }),
    ).toBeVisible();
    const checker = activity
      .getByRole('listitem')
      .filter({ hasText: 'Check the upper bound' });
    const name = await checker.locator('.task-agent').innerText();
    expect(name).not.toMatch(/agent|reviewer/i);
    await screenshot('activity');

    // The waiting message says who sent it.
    await reviewer.click();
    await expect(page.locator('run-header .agent-name')).toHaveText('reviewer');
    const queue = conversation.locator('queued-follow-ups');
    const waiting = queue.getByRole('listitem');
    await expect(waiting).toHaveCount(1);
    await expect(waiting).toContainText(`${name} → reviewer ${MESSAGE}`);
    await expect(
      waiting.getByRole('button', { name: /this message/ }),
    ).toHaveCount(0);

    // What a person queues behind it stays theirs to edit or cancel until the
    // agent reads it.
    const field = conversation.getByRole('textbox', {
      name: 'Follow-up message',
    });
    for (const text of ['Check n = 2 too.', 'Never mind the lemma.']) {
      await field.fill(text);
      await field.press('Enter');
      await expect(waiting.filter({ hasText: text })).toBeVisible();
    }
    await screenshot('waiting-message');
    await waiting
      .filter({ hasText: 'Never mind' })
      .getByRole('button', { name: 'Cancel this message' })
      .click();
    await expect(waiting).toHaveCount(2);
    await field.fill('And n = 1.');
    await waiting
      .filter({ hasText: 'Check n = 2 too.' })
      .getByRole('button', { name: 'Edit this message' })
      .click();
    await expect(waiting).toHaveCount(1);
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('And n = 1.\n\nCheck n = 2 too.');
    await screenshot('edit-message');
    await field.press('Enter');
    await expect(waiting).toHaveCount(2);

    // The sender's own transcript shows it, and leads to the recipient.
    await task.click();
    await checker.click();
    await conversation.getByText(/^Worked for/).click();
    const sent = conversation
      .locator('.run-message')
      .filter({ hasText: MESSAGE });
    await expect(sent).toContainText(`${name} → reviewer`);
    await screenshot('sent-message');
    await sent.getByRole('button', { name: 'Open reviewer' }).click();
    await expect(page.locator('run-header .agent-name')).toHaveText('reviewer');

    // Read, it stands in the recipient's transcript, and the task's own
    // agent can look it up.
    release.resolve();
    await expect(conversation).toContainText('Reviewed with n > 2.');
    await expect(
      conversation.locator('.run-message').filter({ hasText: MESSAGE }),
    ).toContainText(`${name} → reviewer`);
    await expect(queue).toHaveCount(0);
    await expect(conversation.locator('user-message')).toHaveText(
      /And n = 1\.\s+Check n = 2 too\./,
    );
    await expect(conversation).not.toContainText('Never mind');
    await screenshot('read-message');
    await expect.poll(() => lookedBack).toContain(MESSAGE);
    expect(lookedBack).toContain(name);

    // The rail names each agent before what it does.
    await task.locator('#run-tab-expand-button').click();
    await expect(
      page
        .locator('.shell-project-runs run-tab')
        .filter({ hasText: 'Review Lemma 3' }),
    ).toContainText('reviewer');

    // The project's page says what came of the task. Both it and Search lead
    // back there.
    await page.locator('.shell-project-row').click();
    const past = page.locator('project-overview .row');
    await expect(past).toHaveCount(1);
    await expect(past).toContainText('The proof holds for n > 2.');
    await screenshot('project-page');
    const title = page.locator('#activeRunName');
    await past.getByRole('button', { name: 'Check the proof' }).click();
    await expect(title).toHaveText('Check the proof');
    await page.locator('.shell-project-row').click();
    await expect(past).toBeVisible();
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await page.keyboard.type('proof check');
    await expect(page.locator('.desktop-command-palette-item')).toHaveText(
      /^\s*Check the proof/,
    );
    await screenshot('task-search');
    await page.keyboard.press('Enter');
    await expect(title).toHaveText('Check the proof');
  } finally {
    release.resolve();
    server.close();
    server.closeAllConnections();
  }
});
