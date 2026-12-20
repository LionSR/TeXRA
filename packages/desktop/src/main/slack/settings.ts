// Node imports
import { hash, randomBytes } from 'node:crypto';

// Third-party imports
import { Effect, FiberHandle, Stream } from 'effect';

// Local imports - Slack connection and the desktop browser sign-in
import { loginWithLoopback } from '@texra-ai/llm/node';
import { GlobalValues, Secrets } from '@texra-ai/worldline/plugins';
import { SlackCommand } from '../../shared/desktopSlackMessages.js';
import {
  SLACK,
  slackThreads,
  changeSlack,
  findSlackThread,
  slackSecretKey,
} from './profile.js';
import { SlackFailed, SLACK_RELAY, slackRelay } from './relay.js';
import { parsedRoute } from '../desktopIpcTypes.js';
import type { DesktopWindowHost } from '../desktopWindowHost.js';

/** The window owns the login attempt. Its browser link works in any
 * browser on this machine while the loopback listener is open. */
export const desktopSlackSettings = Effect.fn('desktop.slackSettings')(
  function* (host: DesktopWindowHost, opened: Stream.Stream<void>) {
    const { dialogs, previewHost, window } = host;
    const values = yield* GlobalValues;
    const secrets = yield* Secrets;
    const signingIn = yield* FiberHandle.make<void>();
    let signInUrl: string | null = null;
    const read = values.get(SLACK, 'profile');
    const publish = Effect.gen(function* () {
      const profile = yield* read;
      const connection = profile && {
        team: profile.team,
        user: profile.user,
        name: profile.name,
        member: profile.member,
      };
      host.post({
        command: 'desktop:slack:state',
        signInUrl,
        connection: connection ?? null,
        threads: profile
          ? (yield* slackThreads(values, profile)).map(({ value }) => ({
              run: value.run,
              direct: value.channel.startsWith('D'),
              channelName: value.channelName,
            }))
          : [],
      });
    });
    yield* Stream.merge(values.changes(SLACK, ['profile']), opened).pipe(
      Stream.runForEach(() => host.reported(publish)),
      Effect.forkScoped,
    );

    const connect = Effect.gen(function* () {
      const current = yield* read;
      const secret = current
        ? yield* secrets.get(slackSecretKey(current.id))
        : randomBytes(32).toString('hex');
      if (!secret)
        return yield* new SlackFailed({
          message:
            'Disconnect the missing account before connecting to Slack again.',
        });
      const relay = slackRelay(secret);
      const verifier = randomBytes(32).toString('hex');
      const challenge = hash('sha256', verifier, 'hex');
      yield* loginWithLoopback({
        loopback: {
          displayName: 'Slack',
          ports: [0],
          callbackPath: '/slack/callback',
        },
        authorize: (port) =>
          Effect.succeed({
            url: `${SLACK_RELAY}/install?challenge=${challenge}&port=${port}`,
            state: `${port}.${challenge}`,
          }),
        openBrowser: (url) =>
          Effect.gen(function* () {
            signInUrl = url;
            yield* publish;
            yield* previewHost.openExternal(url);
          }),
        exchange: (_, { code }) =>
          Effect.gen(function* () {
            const account = yield* relay.pair(code, verifier);
            if (current) {
              if (
                account.id !== current.id ||
                account.team !== current.team ||
                account.user !== current.user
              )
                return yield* new SlackFailed({
                  message:
                    'Sign in with the Slack account already connected to this computer.',
                });
              yield* changeSlack(current, account);
              return;
            }
            const key = slackSecretKey(account.id);
            yield* secrets.set(key, secret).pipe(
              Effect.andThen(changeSlack(undefined, account)),
              Effect.onError(() =>
                Effect.all([relay.disconnect, secrets.delete(key)], {
                  mode: 'result',
                }).pipe(
                  Effect.flatMap((results) =>
                    results.some((result) => result._tag === 'Failure')
                      ? Effect.logWarning(
                          'Could not fully remove an incomplete Slack connection.',
                        )
                      : Effect.void,
                  ),
                ),
              ),
            );
          }).pipe(Effect.uninterruptible),
      });
      if (!window.isDestroyed()) {
        window.show();
        window.focus();
      }
    }).pipe(
      Effect.ensuring(
        Effect.suspend(() => {
          signInUrl = null;
          return host.reported(publish);
        }),
      ),
    );

    return {
      'desktop:slack': parsedRoute(SlackCommand, (message) =>
        Effect.gen(function* () {
          const { action } = message;
          if (action === 'read') return yield* publish;
          if (action === 'cancel') return yield* FiberHandle.clear(signingIn);
          if (action === 'connect') {
            yield* FiberHandle.run(signingIn, host.reported(connect), {
              onlyIfMissing: true,
            });
            return;
          }
          const profile = yield* read;
          if (!profile) return;
          if (action === 'open') {
            const thread = yield* findSlackThread(profile, message.run);
            const secret = yield* secrets.get(slackSecretKey(profile.id));
            if (!thread || !secret)
              return yield* new SlackFailed({
                message: 'This Slack conversation is no longer connected.',
              });
            const { url } = yield* slackRelay(secret).permalink(
              thread.value.channel,
              thread.key.slice(thread.key.lastIndexOf(':') + 1),
            );
            return yield* previewHost.openExternal(url);
          }
          if (
            !(yield* dialogs.confirm({
              message: `Disconnect ${profile.name} from this computer?`,
              detail:
                'Pending Slack messages and personal access will be removed. Conversations in TeXRA and messages in Slack will stay where they are.',
              action: 'Disconnect',
            }))
          )
            return;
          yield* FiberHandle.clear(signingIn);
          const secret = yield* secrets.get(slackSecretKey(profile.id));
          if (secret) yield* slackRelay(secret).disconnect;
          else
            yield* dialogs.notify(
              'warning',
              'This computer lost its Slack credential. Remove the app in Slack to revoke the connection.',
            );
          yield* changeSlack(profile, undefined);
        }),
      ),
    };
  },
);
