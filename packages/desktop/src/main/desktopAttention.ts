// What the desktop tells the user about projects they are not looking at: the
// dock badge counts the requests open across them, and a new request or a
// finished top-level run raises an OS notification that leads to its run.

import { app, Notification } from 'electron';
import { Effect, FiberMap, Stream, SubscriptionRef } from 'effect';

import {
  isChildRun,
  runStatusKey,
  runViewOf,
} from '@texra-ai/worldline/schemas';
import { logFailure } from '@texra-ai/worldline/plugins';
import { runAttentionLine } from '@ui/copy/runStatus';

import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';
import type { RunId } from '@texra-ai/worldline/schemas';

/** The app icon's badge and the OS notification centre. */
export function electronAttentionPort(
  reveal: (key: string, runId: RunId) => void,
) {
  // Each project's one live notification, held because one the collector
  // reclaims delivers no click.
  const liveNotifications = new Map<string, Notification>();
  return {
    /** The count on the app icon; 0 clears it. */
    setBadgeCount: (count: number) => {
      if (!DESKTOP_HEADLESS) app.setBadgeCount(count);
    },
    /** Project `key`'s notification, replacing its last; clicking it shows
     *  `runId` there. */
    notify: (key: string, title: string, body: string, runId: RunId) => {
      if (DESKTOP_HEADLESS || !Notification.isSupported()) return;
      const notification = new Notification({ title, body });
      const release = () => {
        if (liveNotifications.get(key) === notification)
          liveNotifications.delete(key);
      };
      notification.on('click', () => {
        release();
        reveal(key, runId);
      });
      notification.on('close', release);
      notification.on('failed', release);
      const superseded = liveNotifications.get(key);
      liveNotifications.set(key, notification);
      superseded?.close();
      notification.show();
    },
    dismiss: (key: string) => {
      const shown = liveNotifications.get(key);
      liveNotifications.delete(key);
      shown?.close();
    },
  };
}

/** Follow every open project's view for the process lifetime. The first view
 *  of a project only records it, so opening one notifies nothing. */
export const followDesktopAttention = Effect.fnUntraced(function* (
  projects: DesktopProjectRegistry,
  port: ReturnType<typeof electronAttentionPort>,
  /** The project in front of the user, which the window writes. */
  inFront: SubscriptionRef.SubscriptionRef<DesktopProject | null>,
) {
  // Each follower contributes its own request count for its lifetime.
  // Read the initial total once all the reopened projects have joined.
  let pending = 0;
  let badge: number | undefined;
  const updateBadge = () => {
    if (badge !== pending) port.setBadgeCount(pending);
    badge = pending;
  };
  /** One notification per view that brings news the user cannot see: a line
   *  for every run, its click leading to the first. */
  const announce = Effect.fnUntraced(function* (project: DesktopProject) {
    let count = project.session.view.current().listing.requests.length;
    pending += count;
    yield* project.session.view.attention.pipe(
      Stream.runForEach(({ listing: view, arrived, finished }) =>
        Effect.sync(() => {
          if (count !== view.requests.length) {
            pending += view.requests.length - count;
            count = view.requests.length;
            updateBadge();
          }
          if (SubscriptionRef.getUnsafe(inFront) === project) return;
          const asking = [...new Set(arrived.map(({ runId }) => runId))]
            .map((runId) => runViewOf(view, runId))
            .filter((run) => run !== undefined);
          // A child's ending is its parent's news.
          const ended = finished.filter((run) => !isChildRun(run));
          const first = asking[0] ?? ended[0];
          if (first)
            port.notify(
              project.key,
              project.display.name,
              [
                ...asking.map((run) => runAttentionLine(run, 'waitingOnUser')),
                ...ended.map((run) => runAttentionLine(run, runStatusKey(run))),
              ].join('\n'),
              first.id,
            );
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          pending -= count;
        }),
      ),
    );
  });
  const announcers = yield* FiberMap.make<DesktopProject, void, never>();
  // An OS badge or notification failure must not stop opening a project.
  const report = Effect.catchDefect(
    logFailure(
      'desktop',
      'The dock badge or notification could not be updated',
    ),
  );
  yield* projects.observe({
    bind: (project) =>
      FiberMap.run(announcers, project, announce(project)).pipe(Effect.asVoid),
    release: (project) =>
      FiberMap.remove(announcers, project).pipe(
        Effect.andThen(Effect.sync(() => port.dismiss(project.key))),
        report,
      ),
    show: () => Effect.sync(updateBadge).pipe(report),
  });
  yield* Effect.all(
    [
      FiberMap.join(announcers),
      SubscriptionRef.changes(inFront).pipe(
        Stream.changesWith((a, b) => a === b),
        Stream.runForEach((shown) =>
          shown ? Effect.sync(() => port.dismiss(shown.key)) : Effect.void,
        ),
      ),
    ],
    { concurrency: 'unbounded', discard: true },
  );
}, Effect.scoped);
