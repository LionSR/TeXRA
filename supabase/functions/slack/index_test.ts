// Failure modes at the Slack boundary: a forged or replayed request, a
// bot/edit starting a run, a button leaving its thread, or forwarding the
// raw envelope (including Slack response URLs) to a computer.
import { assert, assertEquals } from '@std/assert';
import { slackEvent, signedBySlack, slackReply } from './messages.ts';

// A raw link in plain text is unreadable. Rendering Markdown in a send
// confirmation can conceal the destination behind the label.
Deno.test('Slack renders labeled links in answers and preserves literal approval text', () => {
  const thread = { channel: 'D123', thread: '1761000000.123456' };
  const text = '**Summary**\n\n[Open the report](https://example.org/report)';
  const answer = slackReply(thread, { text });
  assert('markdown_text' in answer);
  assertEquals(answer.markdown_text, text);
  assert(!('text' in answer) && !('blocks' in answer));
  assertEquals(answer.thread_ts, thread.thread);
  const review = slackReply(thread, {
    text,
    buttons: [{ label: 'Send', value: 'a'.repeat(64) }],
  });
  assert('blocks' in review);
  assertEquals(review.blocks[0], {
    type: 'section',
    text: { type: 'plain_text', text, emoji: false },
  });
  assertEquals(review.blocks.at(-1)?.type, 'actions');
});

Deno.test('verify the raw form body, signature and clock before decoding Slack', async () => {
  const now = 1761000000;
  const body = 'payload=%7B%22sample%22%3Atrue%7D';
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode('test-only'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const bytes = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`v0:${now}:${body}`),
  );
  const signature =
    'v0=' +
    Array.from(new Uint8Array(bytes), (v) =>
      v.toString(16).padStart(2, '0'),
    ).join('');
  const headers = new Headers({
    'x-slack-request-timestamp': String(now),
    'x-slack-signature': signature,
  });
  assert(await signedBySlack('test-only', headers, body, now));
  assert(
    !(await signedBySlack('test-only', headers, decodeURIComponent(body), now)),
  );
  assert(!(await signedBySlack('test-only', headers, body, now + 301)));
  assert(!(await signedBySlack('test-only', headers, body, now - 301)));
  headers.set('x-slack-signature', 'v0=bad');
  assert(!(await signedBySlack('test-only', headers, body, now)));
});

Deno.test('only human mentions and DMs retain their original thread and event ID', () => {
  const envelope = {
    type: 'event_callback',
    event_id: 'Ev11',
    team_id: 'T123',
    api_app_id: 'A123',
  };
  const event = {
    type: 'app_mention',
    channel: 'C123',
    user: 'U123',
    ts: '1761000000.123456',
    text: '<@UBOT> hi',
    thread_ts: '1761000000.123450',
  };
  const receive = (change: object) =>
    slackEvent({ ...envelope, event: { ...event, ...change } }, 'A123');
  // An app's attribution must not turn a bare mention into an instruction.
  assertEquals(receive({ text: '<@UBOT>\n\n*Sent using* <@UAPP>' })?.body, {
    ts: event.ts,
    text: '<@UBOT>',
  });
  assertEquals(receive({ text: 'Ask <@UAPP> about this.' })?.body, {
    ts: event.ts,
    text: 'Ask <@UAPP> about this.',
  });
  assertEquals(receive({}), {
    team: 'T123',
    user: 'U123',
    id: 'Ev11',
    channel: 'C123',
    thread: event.thread_ts,
    body: { text: event.text, ts: event.ts },
  });
  assertEquals(
    receive({
      type: 'message',
      channel_type: 'im',
      channel: 'D123',
      thread_ts: undefined,
    })?.thread,
    event.ts,
  );
  for (const channel_type of ['group', 'channel']) {
    const reply = { type: 'message', channel_type, text: 'continue' };
    assertEquals(receive(reply)?.body, {
      ts: event.ts,
      text: 'continue',
      threadReply: true,
    });
    assertEquals(receive({ ...reply, thread_ts: undefined }), null);
    assertEquals(receive({ ...reply, thread_ts: event.ts }), null);
    // A screenshot used to discard the entire follow-up. Only its Slack
    // file id may cross the mailbox, never an externally supplied URL.
    assertEquals(
      receive({
        ...reply,
        subtype: 'file_share',
        files: [{ id: 'F123', url_private: 'https://example.org/untrusted' }],
      })?.body,
      {
        ts: event.ts,
        text: 'continue',
        threadReply: true,
        files: ['F123'],
      },
    );
  }
  for (const change of [
    { bot_id: 'B1' },
    { subtype: 'message_changed' },
    { type: 'message', channel_type: 'mpim' },
    { user: undefined },
    { thread_ts: 'bad' },
  ])
    assertEquals(receive(change), null);
  assertEquals(slackEvent({ ...envelope, event }, 'A987'), null);
});

Deno.test('only a TeXRA button with a parent thread becomes a decision', () => {
  const payload = {
    type: 'block_actions',
    api_app_id: 'A123',
    team: { id: 'T123' },
    user: { id: 'U123', team_id: 'T123' },
    channel: { id: 'C123' },
    container: { type: 'message', thread_ts: '1761000000.123450' },
    message: { thread_ts: '1761000000.123450' },
    response_url: 'https://example.invalid/private',
    actions: [
      {
        type: 'button',
        action_id: 'texra.0',
        action_ts: '1761000000.123456',
        value: 'a'.repeat(64),
      },
    ],
  };
  assertEquals(slackEvent(payload, 'A123'), {
    team: 'T123',
    user: 'U123',
    channel: 'C123',
    thread: '1761000000.123450',
    id: 'button:U123:1761000000.123456',
    body: { action: 'a'.repeat(64) },
  });
  assertEquals(
    slackEvent({ ...payload, user: { id: 'U123', team_id: 'T555' } }, 'A123'),
    null,
  );
  assertEquals(
    slackEvent({ ...payload, container: {}, message: {} }, 'A123'),
    null,
  );
  assertEquals(
    slackEvent({ ...payload, actions: [{ action_id: 'other' }] }, 'A123'),
    null,
  );
});
