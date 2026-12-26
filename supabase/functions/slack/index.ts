// Third-party imports
import { Buffer } from 'node:buffer';
import { Hono } from '@hono/hono';
import { bodyLimit } from '@hono/hono/body-limit';
import { getCookie, setCookie, deleteCookie } from '@hono/hono/cookie';
import { Schema } from 'effect';

// Local imports - Edge boundary
import { handleCors } from '../_shared/cors.ts';
import { sha256Hex } from '../_shared/crypto.ts';
import { adminClient, makeAdminClient } from '../_shared/edgeClients.ts';
import { bearerToken, errorResponse, jsonResponse } from '../_shared/http.ts';
import {
  channelName,
  downloadImage,
  exchange,
  permalink,
  postMessage,
  showWorking,
  Target,
  uploadFile,
} from './api.ts';
import { signedBySlack, slackEvent } from './messages.ts';
import { callSlack, Grant, personalCall } from './mcp.ts';
import {
  Pair,
  Read,
  Mailbox,
  Delivery,
  Reply,
  PersonalRequest,
  ThreadAddress,
} from './contract.ts';

import manifest from './manifest.json' with { type: 'json' };

const {
  scopes,
  redirect_urls: [redirect],
} = manifest.oauth_config;
const clientId = Deno.env.get('SLACK_CLIENT_ID');
const clientSecret = Deno.env.get('SLACK_CLIENT_SECRET');
const appId = Deno.env.get('SLACK_APP_ID');
const signingSecret = Deno.env.get('SLACK_SIGNING_SECRET');
if (!clientId || !clientSecret || !appId || !signingSecret)
  throw new Error('Slack configuration missing');

const verifier = /^[a-f0-9]{64}$/;
const oauthState = '__Host-texra-slack';
const validPort = (port: string | undefined) =>
  !!port &&
  /^[1-9]\d{3,4}$/.test(port) &&
  Number(port) >= 1024 &&
  Number(port) <= 65535;

async function mailbox(
  method: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const { data, error } = await adminClient.rpc('slack_' + method, args);
  if (error) {
    // The code alone: the message and details can quote what was sent.
    console.error('Slack mailbox operation failed', method, error.code);
    throw new Error('Mailbox operation failed');
  }
  return data;
}

/** What the mailbox answers `method` with, or nothing when it has no such
 * record. An answer of another shape counts as nothing, since the desktop
 * would repeat a request that failed with a 5xx without end. It is logged by
 * the method's name alone, because it can hold a token. */
async function lookUp<T>(
  schema: Schema.Codec<T, unknown>,
  method: string,
  args: Record<string, unknown>,
): Promise<T | undefined> {
  const answer = await mailbox(method, args);
  if (Schema.is(schema)(answer)) return answer;
  if (answer !== null)
    console.error('Slack mailbox answered in another shape', method);
  return undefined;
}

/** The JSON body of `req`, or nothing when it is not one `schema` takes. */
async function readBody<T>(
  req: { json(): Promise<unknown> },
  schema: Schema.Codec<T, unknown>,
): Promise<T | undefined> {
  const body = await req.json().catch(() => null);
  return Schema.is(schema)(body) ? body : undefined;
}

const app = new Hono<{ Variables: { credential: string } }>().basePath(
  '/slack',
);
app.onError((_error, c) => {
  // Neither Slack's response nor a failing request belongs in the logs.
  console.error('Slack relay failed', c.req.routePath);
  return errorResponse(
    c.req.raw,
    'TeXRA could not complete this Slack operation.',
    502,
  );
});
app.use('*', async (c, next) => {
  const rejected = handleCors(c.req.raw);
  if (rejected) return rejected;
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  await next();
});
app.use('*', bodyLimit({ maxSize: 8 * 1024 * 1024 }));

app.get('/install', (c) => {
  const challenge = c.req.query('challenge');
  const port = c.req.query('port');
  if (!challenge || !verifier.test(challenge) || !validPort(port))
    return c.text('Start in TeXRA Settings → Slack.', 400);
  const url = new URL('https://slack.com/oauth/v2/authorize');
  const state = `${port}.${challenge}`;
  setCookie(c, oauthState, state, {
    path: '/',
    secure: true,
    httpOnly: true,
    sameSite: 'Lax',
    maxAge: 600,
  });
  url.search = new URLSearchParams({
    client_id: clientId,
    scope: scopes.bot.join(','),
    redirect_uri: redirect,
    user_scope: scopes.user.join(','),
    state,
  }).toString();
  return c.redirect(url.href);
});

// The return goes to the originating computer. Neither the Slack OAuth
// code nor either Slack token ever reaches the desktop. The loopback code
// can only be used with the verifier held by the process that started it.
app.get('/callback', async (c) => {
  const { code, state } = c.req.query();
  const match = state?.match(/^([1-9]\d{3,4})\.([a-f0-9]{64})$/);
  if (
    !state ||
    !match ||
    !validPort(match[1]) ||
    getCookie(c, oauthState) !== state
  )
    return c.text('Start in TeXRA Desktop → Settings → Slack.', 400);
  deleteCookie(c, oauthState, { path: '/', secure: true });
  const local = new URL(`http://127.0.0.1:${match[1]}/slack/callback`);
  local.searchParams.set('state', state);
  if (!code) local.searchParams.set('error', 'Authorization cancelled');
  else {
    try {
      const auth = await exchange(
        code,
        redirect,
        clientId,
        clientSecret,
        appId,
      );
      const handoff = Buffer.from(
        crypto.getRandomValues(new Uint8Array(32)),
      ).toString('hex');
      await mailbox('prepare', {
        p_challenge: match[2],
        p_pin_hash: await sha256Hex(handoff),
        p_team: auth.team.id,
        p_user: auth.authed_user.id,
        p_name: auth.team.name,
        p_bot: auth.bot_user_id,
        p_token: JSON.stringify({
          bot: auth.access_token,
          user: auth.authed_user.access_token,
          member: auth.member,
        }),
      });
      local.searchParams.set('code', handoff);
    } catch {
      console.error('Slack authorization failed');
      local.searchParams.set('error', 'Could not authorize this Slack account');
    }
  }
  return c.redirect(local.href, 303);
});

const Challenge = Schema.Struct({
  type: Schema.Literal('url_verification'),
  challenge: Schema.NonEmptyString,
});
const Uninstalled = Schema.Struct({
  type: Schema.Literal('event_callback'),
  team_id: Schema.NonEmptyString,
  api_app_id: Schema.NonEmptyString,
  event: Schema.Struct({ type: Schema.Literal('app_uninstalled') }),
});

app.post('/events', async (c) => {
  const req = c.req.raw;
  const raw = await req.text();
  if (
    !(await signedBySlack(signingSecret, req.headers, raw, Date.now() / 1000))
  )
    return c.body(null, 401);
  const json = req.headers
    .get('content-type')
    ?.includes('application/x-www-form-urlencoded')
    ? new URLSearchParams(raw).get('payload')
    : raw;
  if (!json) return c.body(null, 400);
  const input: unknown = JSON.parse(json);
  if (Schema.is(Challenge)(input))
    return c.json({ challenge: input.challenge });
  if (Schema.is(Uninstalled)(input) && input.api_app_id === appId) {
    await mailbox('forget', { p_team: input.team_id, p_credential: null });
  } else {
    const event = slackEvent(input, appId);
    if (event)
      await mailbox('receive', {
        p_team: event.team,
        p_user: event.user,
        p_id: event.id,
        p_channel: event.channel,
        p_thread: event.thread,
        p_body: event.body,
      });
  }
  return c.body(null, 200);
});

const Reminder = Schema.Struct({ nonce: Schema.String.check(Schema.isUUID()) });
app.post('/remind', async (c) => {
  const input = await readBody(c.req, Reminder);
  if (!input) return c.body(null, 400);
  const address = await lookUp(Target, 'reminder', { p_nonce: input.nonce });
  if (address)
    await postMessage(address, {
      text: 'TeXRA hasn’t heard from your computer. Open TeXRA there to pick up pending messages within 24 hours of sending them.',
    });
  return c.body(null, 204);
});

// This credential is local to the relay. It never authenticates against
// Supabase Auth or the other APIs in the production project.
app.use('*', async (c, next) => {
  const secret = bearerToken(c.req.raw);
  if (!secret || !verifier.test(secret))
    return errorResponse(c.req.raw, 'Connect Slack in TeXRA.', 401);
  c.set('credential', await sha256Hex(secret));
  await next();
});

app.post('/pair', async (c) => {
  const input = await readBody(c.req, Pair);
  if (!input) return errorResponse(c.req.raw, 'Invalid code.', 400);
  const profile = await lookUp(Mailbox, 'pair', {
    p_credential: c.get('credential'),
    p_pin_hash: await sha256Hex(input.code),
    p_challenge: await sha256Hex(input.verifier),
  });
  if (!profile)
    return errorResponse(c.req.raw, 'Invalid or expired code.', 401);
  return jsonResponse(c.req.raw, profile, 200);
});

app.post('/permalink', async (c) => {
  const req = c.req.raw;
  const input = await readBody(c.req, ThreadAddress);
  if (!input) return errorResponse(req, 'Invalid Slack thread.', 400);
  const grant = await lookUp(Grant, 'personal', {
    p_credential: c.get('credential'),
    p_event: null,
  });
  if (!grant)
    return errorResponse(req, 'Connect your Slack account in Settings.', 403);
  return jsonResponse(req, { url: await permalink(grant.token, input) }, 200);
});

app.post('/personal', async (c) => {
  const req = c.req.raw;
  const input = await readBody(c.req, PersonalRequest);
  if (!input) return errorResponse(req, 'Invalid Slack request.', 400);
  const grant = await lookUp(Grant, 'personal', {
    p_credential: c.get('credential'),
    p_event: input.event,
  });
  if (!grant)
    return errorResponse(req, 'Connect your Slack account in Settings.', 403);
  if (input.request.action === 'image')
    return jsonResponse(
      req,
      await downloadImage(grant.token, grant.channel, input.request.file),
      200,
    );
  const call = personalCall(grant, input.request);
  if (!call)
    return errorResponse(
      req,
      'Use a direct message or open Bot for that request.',
      403,
    );
  return jsonResponse(req, await callSlack(grant, call), 200);
});

app.post('/disconnect', async (c) => {
  await mailbox('forget', { p_team: null, p_credential: c.get('credential') });
  return c.body(null, 204);
});

const Inbox = Schema.Struct({ id: Schema.NonEmptyString, ...Delivery.fields });

/** Only the signed event determines where the bot can post. */
async function replyTarget(credential: string, id: string) {
  return await lookUp(Target, 'target', {
    p_credential: credential,
    p_id: id,
  });
}

// Keep the private Broadcast connection on the server. It carries no
// message or credential. Read again after subscribing to close the gap
// between an empty inbox and the first notification.
app.post('/next', async (c) => {
  const req = c.req.raw;
  const input = await readBody(c.req, Read);
  if (!input) return errorResponse(req, 'Invalid receipt.', 400);
  const read = async (ack: string | null) => {
    const inbox = await mailbox('read', {
      p_credential: c.get('credential'),
      p_ack: ack,
    });
    if (inbox === null) return null;
    return Schema.decodeUnknownSync(Inbox)(inbox);
  };
  let inbox = await read(input.ack);
  if (inbox && !inbox.event) {
    const client = makeAdminClient();
    const ready = Promise.withResolvers<void>();
    const mail = Promise.withResolvers<void>();
    const stop = () => {
      ready.resolve();
      mail.resolve();
    };
    const timer = setTimeout(stop, 45000);
    req.signal.addEventListener('abort', stop, { once: true });
    const channel = client.channel('slack:' + inbox.id, {
      config: { private: true },
    });
    try {
      channel
        .on('broadcast', { event: 'mail' }, () => mail.resolve())
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') ready.resolve();
          else if (
            status === 'TIMED_OUT' ||
            status === 'CHANNEL_ERROR' ||
            status === 'CLOSED'
          ) {
            ready.reject(new Error('Realtime subscription failed'));
            mail.resolve();
          }
        });
      await ready.promise;
      inbox = await read(null);
      if (inbox && !inbox.event && !req.signal.aborted) {
        await mail.promise;
        inbox = await read(null);
      }
    } finally {
      clearTimeout(timer);
      req.signal.removeEventListener('abort', stop);
      await client.removeChannel(channel);
      await client.realtime.disconnect();
    }
  }
  if (!inbox) return errorResponse(req, 'Slack was disconnected.', 401);
  let event = inbox.event;
  if (event && 'text' in event.body) {
    // Metadata and the working indicator use the bot's own access.
    // Slack may throttle one operation independently of the others.
    try {
      const target = await replyTarget(c.get('credential'), event.id);
      if (target) {
        const [link, status, name] = await Promise.allSettled([
          permalink(target.token, {
            channel: target.channel,
            thread: event.body.ts,
          }),
          showWorking(target),
          channelName(target.token, target.channel),
        ]);
        if (status.status === 'rejected')
          console.warn('Slack could not show the working status.');
        if (link.status === 'rejected')
          console.warn('Slack could not provide a message link.');
        if (name.status === 'rejected')
          console.warn('Slack could not provide the channel name.');
        event = {
          ...event,
          body: {
            ...event.body,
            url: link.status === 'fulfilled' ? link.value : undefined,
            channelName: name.status === 'fulfilled' ? name.value : undefined,
          },
        };
      }
    } catch (error) {
      console.warn(
        'Could not load the Slack message context',
        error instanceof Error ? error.name : 'unknown',
      );
    }
  }
  return jsonResponse(req, { bot: inbox.bot, event }, 200);
});

app.post('/reply', async (c) => {
  const input = await readBody(c.req, Reply);
  if (!input) return errorResponse(c.req.raw, 'Invalid reply.', 400);
  const address = await replyTarget(c.get('credential'), input.id);
  if (!address)
    return errorResponse(c.req.raw, 'This Slack thread has expired.', 410);
  await postMessage(address, input);
  return c.body(null, 204);
});

app.post('/file', async (c) => {
  const req = c.req.raw;
  const id = c.req.header('x-texra-event');
  const encoded = c.req.header('x-texra-file');
  if (!id || !encoded) return errorResponse(req, 'Missing file details.', 400);
  let filename: string;
  try {
    filename = decodeURIComponent(encoded);
  } catch {
    return errorResponse(req, 'Invalid filename encoding.', 400);
  }
  if (
    !filename ||
    filename.length > 255 ||
    /[/\\\p{C}]/u.test(filename) ||
    filename === '.' ||
    filename === '..'
  )
    return errorResponse(req, 'Invalid filename.', 400);
  const address = await replyTarget(c.get('credential'), id);
  if (!address)
    return errorResponse(req, 'This Slack thread has expired.', 410);
  const bytes = await req.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > 8 * 1024 * 1024)
    return errorResponse(req, 'Invalid file size.', 400);
  await uploadFile(address, filename, bytes);
  return c.body(null, 204);
});

Deno.serve(app.fetch);
