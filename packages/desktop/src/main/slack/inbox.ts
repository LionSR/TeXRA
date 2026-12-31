// Node imports
import { Buffer } from 'node:buffer';
import { hash } from 'node:crypto';

// Third-party imports
import { Effect, FiberMap, FileSystem, Option, Result, Stream } from 'effect';
import { HttpClient } from 'effect/http';

// Local imports - desktop projects and conversations
import type { Session } from '@texra-ai/worldline';
import { type PresentationEventHandlers } from '@texra-ai/worldline/host';
import {
  AppState,
  GlobalValues,
  Secrets,
  Settings,
  cappedBackoff,
  randomizedExponentialBackoff,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import {
  acceptsFollowUp,
  atRest,
  headExcerpt,
  isRunId,
  joinFacts,
  failedTurnOf,
  outcomeOf,
  runViewOf,
  selectedRunOf,
  topRuns,
  transcriptOf,
  SelectedRunSchema,
  toErrorMessage,
  truncateWithEllipsis,
} from '@texra-ai/worldline/schemas';
import { entryAgent } from '@texra/agent/entryAgent';
import { Bot } from '@texra/tools/CoordinateTool';
import { generatePastedImageName } from '@texra/shared/utils/pastedImageName';
import { savePastedImageBuffer } from '@texra/utils/files/pastedImageUtils';
import { createHostRunActions } from '@texra/controllers/session/hostRunActions';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import { shownFailureText } from '@ui/copy/modelAccess';
import { chooseLaunchModel, BOT_MODEL } from '@texra/model/modelOptions';
import { BOT_NAME } from '../../shared/desktopCommandSurface.js';
import type { Incoming, SlackButton } from '@cloud/slack';
import {
  openBotProject,
  type DesktopProjectRegistry,
} from '../desktopProjects.js';
import type { DesktopWindows } from '../desktopWindows.js';
import {
  SlackFailed,
  SLACK_MESSAGE_LIMIT,
  slackRelay,
  type SlackRelay,
} from './relay.js';
import {
  changeSlack,
  botHome,
  SLACK_SERVICE,
  isDirectChannel,
  slackPlace,
  slackProfiles,
  slackThreads,
  slackTurn,
  slackSecretKey,
  type SlackProfile,
  type SlackThread as Thread,
  THREADS,
} from './profile.js';
import { answerRequest, requestCard, requestsFor } from './requests.js';
import { outputFiles } from './files.js';

const retry = cappedBackoff(
  randomizedExponentialBackoff('1 second'),
  '1 minute',
);
const warning = (message: string) =>
  Effect.logWarning(message).pipe(withLogChannel('Slack'));
const TASK_FAILED = 'The task failed. Open it in TeXRA for details.';
const expired =
  'This conversation is no longer available. Start a new Slack thread.';

/** A notice's words in a Slack reply: the thread has no buttons for an
 *  instruction's actions, so it reads the message alone. */
const NOTICE_TEXT: PresentationEventHandlers<string> = {
  requestShowError: shownFailureText,
  requestShowInstruction: ({ message }) => message,
};

/**
 * Decode and start `config` through the windows' one launch path, which logs
 * a launch that did not start and words its reason. That reason fails the
 * delivery as a `SlackFailed`, which the inbox replies in the thread, so a
 * missing key or a model that cannot run is said there as itself.
 */
const launchFromSlack = (session: Session, config: unknown) =>
  Effect.suspend(() => {
    let reason: string | undefined;
    const { runValidated } = createHostRunActions({
      session,
      present: {
        emit: (event, payload) =>
          Effect.sync(() => {
            reason = NOTICE_TEXT[event](payload);
          }),
      },
      launched: () => Effect.void,
    });
    return decodeLaunchConfig(config).pipe(
      Effect.flatMap((decoded) => runValidated(decoded)),
      Effect.mapError(
        (error) =>
          new SlackFailed({ message: reason ?? toErrorMessage(error) }),
      ),
    );
  });

// A button names the task as it was when the answer went out. Never open
// a replacement that happens to have the same ID, or accept a folder path
// from Slack. A rename is fine.
function linkedTask(
  projects: DesktopProjectRegistry,
  source: Thread['run'],
  id: string | undefined,
) {
  if (id === undefined || !isRunId(id)) return undefined;
  for (const project of projects.state.open) {
    const { historyId, listing } = project.session.view.current();
    const task = runViewOf(listing, id);
    if (!historyId || !task) continue;
    const target = hash(
      'sha256',
      JSON.stringify([
        source.historyId,
        source.runId,
        source.createdAt,
        historyId,
        id,
        task.createdAt,
      ]),
      'hex',
    );
    const title = task.title && task.title !== id ? task.title : 'Task';
    const label = truncateWithEllipsis(
      joinFacts([project.display.name, title]).replace(/\s+/gu, ' '),
      68,
    );
    return { key: project.key, id, label, value: `open:${id}:${target}` };
  }
  return undefined;
}

// The listing arrives before the transcript when a thread is reopened.
// Hold the subscription for exactly as long as the watcher or click needs it.
const threadViews = (session: Session, thread: Thread) =>
  Stream.unwrap(
    Effect.as(session.view.subscribe([thread.run.runId]), session.view.changes),
  ).pipe(
    Stream.filter(
      (view) =>
        !selectedRunOf(view, thread.run) ||
        !!transcriptOf(view, thread.run.runId),
    ),
  );

/** Follow only the Slack turn. A later turn from a local window is private.
 * A pending request does not block the inbox that brings its answer. */
const followTurn = Effect.fn('slack.followTurn')(function* (
  projects: DesktopProjectRegistry,
  session: Session,
  key: string,
  thread: Thread,
  event: string,
  relay: SlackRelay,
) {
  const values = yield* GlobalValues;
  const { run: selection } = thread;
  const pending = thread.replies?.[event];
  if (!pending) return;
  const announced = new Set(pending);
  const save = (cards: readonly string[] | null) =>
    values.modify(THREADS, [key], (current) => {
      const latest = current[key];
      if (!latest?.replies?.[event])
        return Result.succeed([undefined] as const);
      const replies = { ...latest.replies };
      if (cards) replies[event] = cards;
      else delete replies[event];
      return Result.succeed([
        undefined,
        {
          [key]: {
            ...latest,
            replies: Object.keys(replies).length ? replies : undefined,
          },
        },
      ] as const);
    });
  const reply = (text: string, buttons?: Parameters<SlackRelay['reply']>[2]) =>
    relay.reply(event, text, buttons).pipe(
      Effect.retry({
        schedule: retry,
        // Acknowledged messages do not reappear in the inbox. Keep the
        // watcher until delivery or the relay expires the receipt (410).
        while: ({ status }) =>
          status === undefined ||
          status === 408 ||
          status === 429 ||
          status >= 500,
      }),
    );
  // Closing a session ends its stream even when the service is still
  // working. Only a delivered answer or an expired receipt ends the wait.
  const finish = (text: string, buttons?: Parameters<SlackRelay['reply']>[2]) =>
    reply(text, buttons).pipe(Effect.andThen(save(null)), Effect.as(false));
  yield* threadViews(session, thread).pipe(
    Stream.runForEachWhile(
      Effect.fnUntraced(function* (view) {
        const run = selectedRunOf(view, thread.run);
        if (!run) return yield* finish(expired);
        const turn = slackTurn(view, thread, event);
        // A message sent after Stop can wake the run. Until it does,
        // the listing still shows the outcome of the previous turn.
        const queued = run.queuedFollowUps.find((q) => q.followUpId === event);
        const outcome = outcomeOf(run);
        if (
          !turn &&
          !queued?.interrupted &&
          (!outcome || run.messageSource?.deliveryId !== event)
        )
          return true;
        if (
          !turn?.continued &&
          (queued?.interrupted ||
            outcome === 'cancelled' ||
            outcome === 'failed')
        ) {
          return yield* finish(
            outcome === 'failed' ? TASK_FAILED : 'The task was stopped.',
          );
        }
        const requests =
          !turn || turn.continued ? [] : requestsFor(view.listing, run.id);
        for (const request of requests) {
          if (announced.has(request.requestId)) continue;
          const card = yield* requestCard(session, request);
          if (!card) continue;
          yield* reply(card.text, card.buttons);
          announced.add(request.requestId);
          yield* save([...announced]);
        }
        if (requests.length || (!turn?.continued && !atRest(run))) return true;
        const failed = turn?.continued ? undefined : failedTurnOf(run);
        // The turn is sent again after its plan resets, and that answer is
        // the one to post. The thread is told once.
        if (failed?.resendAt !== undefined) {
          const notice = `resend:${failed.resendAt}`;
          if (!announced.has(notice)) {
            yield* reply(
              'The usage limit is reached. The task continues by itself after the reset.',
            );
            announced.add(notice);
            yield* save([...announced]);
          }
          return true;
        }
        // The failure leads what the turn wrote before it, so that text does
        // not read as the answer.
        const text = [failed && TASK_FAILED, turn?.text]
          .filter((part) => part !== undefined && part !== '')
          .join('\n\n');
        const files = yield* outputFiles(
          session,
          selection,
          turn?.continued ? undefined : turn,
        ).pipe(
          Effect.map(({ offers }) => offers),
          Effect.catch(() =>
            warning('Could not list Slack attachments.').pipe(Effect.as([])),
          ),
        );
        const tasks = new Map<string, SlackButton>();
        const answer = headExcerpt(
          text || 'The task finished without a text reply.',
          SLACK_MESSAGE_LIMIT,
        ).replace(
          /(?<![\w/-])(`?)([0-9a-f]{12})\1(?![\w/-])/gu,
          (original, _quote: string, id: string) => {
            const task = linkedTask(projects, selection, id);
            if (!task || (tasks.size >= 15 && !tasks.has(id))) return original;
            tasks.set(id, { label: `Open ${task.label}`, value: task.value });
            return `“${task.label.replace(/[\\*_`[\]<>]/gu, '\\$&')}”`;
          },
        );
        return yield* finish(headExcerpt(answer, SLACK_MESSAGE_LIMIT), [
          ...tasks.values(),
          ...files,
        ]);
      }),
    ),
    Effect.catch((error) =>
      error instanceof SlackFailed && error.status === 410
        ? warning(error.message).pipe(Effect.andThen(save(null)))
        : Effect.fail(error),
    ),
  );
});

/** A DM continues the conversation with this member. A channel thread
 * has its own audience and conversation. Opening either leaves the
 * desktop's selection alone. */
const receive = Effect.fn('slack.receive')(function* (
  projects: DesktopProjectRegistry,
  profile: SlackProfile,
  windows: DesktopWindows,
) {
  const values = yield* GlobalValues;
  const fs = yield* FileSystem.FileSystem;
  const http = yield* HttpClient.HttpClient;
  const secret = yield* (yield* Secrets).get(slackSecretKey(profile.id));
  if (!secret)
    return yield* new SlackFailed({
      status: 401,
      message:
        'The Slack credential is missing. Remove TeXRA from Slack and reconnect in Settings.',
    });
  const relay = slackRelay(secret);
  yield* windows.keepAttached;
  const watchers = yield* FiberMap.make<string, void, never>();
  const root = projects.botRoot;
  const watch = (
    session: Session,
    key: string,
    thread: Thread,
    event: string,
  ) =>
    // Two DMs share a run, but each reply still belongs to its own
    // delivery. Starting the second must not interrupt the first.
    FiberMap.run(
      watchers,
      event,
      followTurn(projects, session, key, thread, event, relay).pipe(
        Effect.scoped,
        Effect.catch((error) =>
          warning(
            error instanceof SlackFailed
              ? error.message
              : 'Could not finish a Slack reply. Open the task in TeXRA.',
          ),
        ),
      ),
    );
  const open = Effect.map(
    openBotProject(projects),
    (project) => project.session,
  );

  // Pending replies survive a restart and closing Bot. The registry replays
  // currently open projects, then reports each reopen, so no polling is needed.
  const prefix = `${profile.id}:`;
  yield* projects.observe({
    bind: (project) => {
      if (project.roots.workspace !== root) return Effect.void;
      return Effect.gen(function* () {
        const pending = (yield* slackThreads(values, profile)).flatMap(
          ({ key, value }) =>
            Object.keys(value.replies ?? {}).map((event) => ({
              key,
              value,
              event,
            })),
        );
        for (const { key, value, event } of pending)
          yield* watch(project.session, key, value, event);
      }).pipe(
        Effect.catch((error) =>
          warning(`Could not restore Slack replies: ${error.message}`),
        ),
        Effect.provideService(GlobalValues, values),
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(HttpClient.HttpClient, http),
      );
    },
    release: () => Effect.void,
    show: () => Effect.void,
  });
  /** The conversation an event belongs to, or nothing when an earlier
   *  connection already took the event in. */
  const conversationOf = Effect.fnUntraced(function* ({
    id,
    channel,
    thread,
  }: typeof Incoming.Type) {
    const session = yield* open;
    const { historyId } = session.view.current();
    if (!historyId) return yield* new SlackFailed({ message: expired });
    // In a DM, the thread tells Slack where to reply. Its messages and
    // buttons must reach the same Bot, even in an older thread.
    const home = isDirectChannel(channel) ? yield* botHome(session) : undefined;
    const key = home?.binding?.key ?? `${prefix}${channel}:${thread}`;
    const prior = home ? home.binding?.value : yield* values.get(THREADS, key);
    if (prior?.event === id || prior?.replies?.[id]) return undefined;
    const run = prior
      ? selectedRunOf(session.view.current(), prior.run)
      : home?.run;
    if (prior && !run) return yield* new SlackFailed({ message: expired });
    return { session, historyId, key, prior, run };
  });
  /** A pressed button opens a task, sends a file, or answers a review or a
   *  pending request. */
  const press = Effect.fn('slack.press')(function* (
    id: string,
    button: { readonly action: string },
    {
      session,
      key,
      prior,
      run,
    }: NonNullable<Effect.Success<ReturnType<typeof conversationOf>>>,
  ) {
    if (!prior || !run) return yield* relay.reply(id, expired);
    const [kind, target] = button.action.split(':');
    if (kind === 'open') {
      const task = linkedTask(projects, prior.run, target);
      if (task?.value !== button.action)
        return yield* relay.reply(
          id,
          'This task is no longer available. Check the project in TeXRA.',
        );
      return windows.revealRun(task.key, task.id);
    }
    if (kind === 'file' && target !== undefined) {
      const loaded = yield* Stream.runHead(threadViews(session, prior));
      if (Option.isNone(loaded) || !selectedRunOf(loaded.value, prior.run))
        return yield* relay.reply(id, expired);
      const turn = slackTurn(loaded.value, prior, target);
      const { read } = yield* outputFiles(session, prior.run, turn);
      const file = yield* read(button.action);
      if (!file)
        return yield* relay.reply(
          id,
          'That request has already closed or the file changed. Check TeXRA for the latest version.',
        );
      // A DM can span many Slack threads. Use the original receipt for
      // both the upload destination and the time limit on the offer.
      return yield* relay.file(target, file.name, file.bytes).pipe(
        Effect.catchIf(
          (error) => error.status === 410,
          () =>
            relay.reply(id, 'This file offer expired. Ask Bot for a new copy.'),
        ),
      );
    }
    if (yield* projects.slack.answer(key, button.action)) return;
    const view = session.view.current();
    if (
      slackTurn(view, prior) &&
      (yield* answerRequest(session, requestsFor(view.listing, run.id), button))
    )
      return;
    yield* relay.reply(id, 'That request has already closed.');
  });
  const deliver = Effect.fn('slack.deliver')(function* (
    event: typeof Incoming.Type,
    bot: string,
  ) {
    const { channel, thread, body, id } = event;
    if ('action' in body) {
      const pressed = yield* conversationOf(event);
      if (pressed) yield* press(id, body, pressed);
      return;
    }
    const text = body.text
      .replaceAll(new RegExp(`<@${bot}(?:\\|[^>]+)?>`, 'g'), '')
      .trim()
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&');
    const files = body.files ?? [];
    if (!text && !files.length)
      return yield* relay.reply(
        id,
        'You’re connected to Bot. Ask a question here or mention @texra in a channel.',
      );
    const conversation = yield* conversationOf(event);
    if (!conversation) return;
    const { session, historyId, key, prior, run } = conversation;
    const direct = isDirectChannel(channel);
    const view = session.view.current();
    // While a question waits, a message without attachments is its answer.
    if (
      prior &&
      run &&
      !files.length &&
      slackTurn(view, prior) &&
      (yield* answerRequest(session, requestsFor(view.listing, run.id), {
        text,
      }))
    )
      return;
    const bind = Effect.fnUntraced(function* (
      selection: typeof SelectedRunSchema.Type,
    ) {
      const next = yield* values.modify(THREADS, [key], (current) => {
        const binding: Thread = {
          channel,
          channelName: body.channelName ?? prior?.channelName,
          event: id,
          run: selection,
          replies: {
            ...current[key]?.replies,
            [id]: [],
          },
        };
        return Result.succeed([binding, { [key]: binding }] as const);
      });
      if (!prior || prior.channelName !== next.channelName)
        yield* projects.slack.newThread;
      yield* watch(session, key, next, id);
    });
    // The service can commit a launch before Desktop records its binding.
    // Reconnect that delivery before fetching any media or starting work.
    if (!prior) {
      const accepted = topRuns(view.listing).find(
        (task) =>
          !task.launch &&
          !task.forkedFrom &&
          task.messageSource?.service === SLACK_SERVICE &&
          task.messageSource.deliveryId === id,
      );
      if (accepted)
        return yield* bind({
          runId: accepted.id,
          historyId,
          createdAt: accepted.createdAt,
        });
    }
    // Store uploads exactly like pasted images, so the model and transcript
    // both get the actual media. A filename in quoted history is not a photo.
    const mediaFiles: string[] = [];
    for (const file of files) {
      const { image } = yield* relay.personal({
        event: id,
        request: { action: 'image', file },
      });
      if (!image) continue;
      const path = yield* savePastedImageBuffer(
        session.roots,
        Buffer.from(image.base64, 'base64'),
        generatePastedImageName(image.mimeType.slice('image/'.length)),
      );
      mediaFiles.push(path);
    }
    const missing =
      mediaFiles.length < files.length
        ? 'Some Slack attachments could not be opened. I can read PNG, JPEG, WebP or GIF images up to 8 MB.'
        : undefined;
    if (!text && !mediaFiles.length)
      return yield* relay.reply(id, missing ?? expired);
    const instruction = text || '(image)';
    // A standalone mention can refer to the line just above it. Within a
    // thread the parent and its replies are the relevant conversation.
    // Bound the read at this message, even when delivering a backlog.
    const context =
      direct || !profile.member
        ? undefined
        : yield* relay
            .personal({
              event: id,
              request: {
                action: 'read',
                channel: 'current',
                thread: thread === body.ts ? undefined : 'current',
                latest: body.ts,
                limit: 6,
              },
            })
            .pipe(
              Effect.timeout('8 seconds'),
              Effect.flatMap((result) =>
                result.error
                  ? Effect.fail(new SlackFailed({ message: result.text }))
                  : Effect.succeed(headExcerpt(result.text, 5000) || undefined),
              ),
              Effect.catch((error) =>
                warning(`Slack history unavailable: ${error._tag}`).pipe(
                  Effect.as(
                    'Nearby messages could not be loaded. Use the Slack tool to read the current channel or thread if needed.',
                  ),
                ),
              ),
            );
    const messageSource = {
      service: SLACK_SERVICE,
      deliveryId: id,
      place: slackPlace(channel, body.channelName),
      workspace: profile.name,
      url: body.url,
      context: [missing, context].filter(Boolean).join('\n') || undefined,
    };
    // Keep the entire selection, including reasoning level. A change to
    // provider order or availability must not switch an existing assistant.
    const state = yield* AppState;
    let model = yield* Settings.stored(state, BOT_MODEL);
    if (!model) {
      const initial =
        run?.model ??
        (yield* chooseLaunchModel(session.roots.config, [])).decision?.model;
      if (!initial)
        return yield* new SlackFailed({
          message: 'Choose a model in Bot in TeXRA first.',
        });
      model = yield* Settings.stateOrCreate(state, BOT_MODEL, () => initial);
    }
    let selection: typeof SelectedRunSchema.Type;
    if (run) {
      if (!acceptsFollowUp(run))
        return yield* new SlackFailed({
          message:
            'This task cannot take a message right now. Open it in TeXRA or start a new Slack thread.',
        });
      if (run.model !== model)
        yield* session.request({ kind: 'run.model', runId: run.id, model });
      selection = prior?.run ?? {
        runId: run.id,
        historyId,
        createdAt: run.createdAt,
      };
      yield* session.request({
        kind: 'followUp.send',
        runId: run.id,
        target: selection,
        text: instruction,
        media: mediaFiles.map((path) => ({ path })),
        messageSource,
      });
    } else {
      const agent = Bot.launch(entryAgent(BOT_NAME));
      const { runId } = yield* launchFromSlack(session, {
        ...agent,
        system: direct
          ? agent.system
          : agent.system +
            '\n\nEveryone in this Slack channel can see your replies, questions and file names. Keep private conversations and unrelated project details out of this thread.',
        model,
        instruction,
        messageSource,
        workingDirectory: root,
        inputFiles: [],
        contextFiles: [],
        mediaFiles,
      });
      const started = runViewOf(session.view.current().listing, runId);
      if (!started) return yield* new SlackFailed({ message: expired });
      selection = { runId, historyId, createdAt: started.createdAt };
    }
    yield* bind(selection);
  });

  // Read once on connect, then immediately after each local delivery.
  // An interrupted acknowledgment is safe to repeat across connections.
  let ack: string | null = null;
  while (true) {
    const { bot, event }: Effect.Success<ReturnType<SlackRelay['next']>> =
      yield* relay.next(ack).pipe(
        Effect.tapError((error) => warning(error.message)),
        Effect.retry({
          schedule: retry,
          while: (error) => error.status !== 401,
        }),
      );
    ack = null;
    if (!event) continue;
    yield* deliver(event, bot).pipe(
      Effect.catch((error) => {
        if (error instanceof SlackFailed && error.status === 410)
          return warning(error.message);
        if (error instanceof SlackFailed && error.status === 401)
          return Effect.fail(error);
        const message =
          error instanceof SlackFailed
            ? error.message
            : 'TeXRA could not process this request. Check Bot and the model in TeXRA Desktop.';
        return warning(message).pipe(
          Effect.andThen(relay.reply(event.id, message)),
        );
      }),
    );
    ack = event.id;
  }
}, Effect.scoped);

/** One listener per desktop process, including when its last window closes.
 * Each change of account interrupts the previous subscription. */
export const followSlack = Effect.fn('desktop.followSlack')(function* (
  projects: DesktopProjectRegistry,
  windows: DesktopWindows,
  notify: (message: string) => Effect.Effect<void>,
) {
  const values = yield* GlobalValues;
  yield* slackProfiles(values).pipe(
    Stream.switchMap((profile) =>
      profile
        ? Stream.fromEffect(
            receive(projects, profile, windows).pipe(
              Effect.catchIf(
                (error) => error instanceof SlackFailed && error.status === 401,
                ({ message }) => Effect.succeed({ profile, message }),
              ),
            ),
          )
        : Stream.empty,
    ),
    // Outside the subscription, which removing the account interrupts.
    Stream.runForEach(({ profile, message }) =>
      Effect.andThen(changeSlack(profile, undefined), notify(message)),
    ),
    Effect.tapError(() =>
      warning('Slack delivery was interrupted. Reconnecting.'),
    ),
    Effect.retry(retry),
  );
});
