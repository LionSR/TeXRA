// What the desktop tells the user about projects they are not looking at: the
// dock badge counts the requests this window can answer across the open
// projects (`attentionOf`), and a new one, or a top-level run whose turn finishes,
// where the user cannot see it raises one OS notification that leads back to
// its run.

import { app, Notification, type BrowserWindow } from 'electron';
import {
  Effect,
  FiberMap,
  Option,
  Number as Num,
  Queue,
  Stream,
  SubscriptionRef,
} from 'effect';

import {
  runViewOf,
  attentionOf,
  runStatusKey,
} from '@texra-ai/worldline/schemas';
import { runAttentionLine } from '@ui/copy/runStatus';

import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';
import type { RunId } from '@texra-ai/worldline/schemas';

/** The host's attention surfaces. */
interface DesktopAttentionPort {
  /** The window is on screen and focused: what it shows, the user sees. */
  windowFocused(): boolean;
  /** The count on the app icon; 0 clears it. */
  setBadgeCount(count: number): void;
  /** Project `key`'s OS notification, replacing its last; clicking it shows
   *  `runId` there. */
  notify(notification: {
    readonly title: string;
    readonly body: string;
    readonly key: string;
    readonly runId: RunId;
  }): void;
  /** Close project `key`'s notification: the user is looking at it. */
  dismiss(key: string): void;
  /** Each time a window of the app gains focus. */
  readonly focused: Stream.Stream<void>;
}

/** The port over Electron: the app icon's badge and the OS notification
 *  centre, clicks leading back through `reveal`. */
export function electronAttentionPort(options: {
  window(): BrowserWindow | null;
  reveal(key: string, runId: RunId): void;
}): DesktopAttentionPort {
  // Each project's one live notification, held so its click can still be
  // delivered (one the collector reclaims cannot deliver it). A newer one for
  // the project replaces it, and looking at the project dismisses it: the OS
  // does not promise a `close`, so at most one per open project is ever held.
  const liveNotifications = new Map<string, Notification>();
  return {
    windowFocused: () => {
      const window = options.window();
      return window !== null && !window.isDestroyed() && window.isFocused();
    },
    setBadgeCount: (count) => {
      if (!DESKTOP_HEADLESS) app.setBadgeCount(count);
    },
    notify: ({ title, body, key, runId }) => {
      if (DESKTOP_HEADLESS || !Notification.isSupported()) return;
      const notification = new Notification({ title, body });
      const release = () => {
        if (liveNotifications.get(key) === notification)
          liveNotifications.delete(key);
      };
      notification.on('click', () => {
        release();
        options.reveal(key, runId);
      });
      notification.on('close', release);
      notification.on('failed', release);
      const superseded = liveNotifications.get(key);
      liveNotifications.set(key, notification);
      superseded?.close();
      notification.show();
    },
    dismiss: (key) => {
      const shown = liveNotifications.get(key);
      liveNotifications.delete(key);
      shown?.close();
    },
    focused: Stream.callback<void>((queue) => {
      const onFocus = () => {
        Queue.offerUnsafe(queue, undefined);
      };
      return Effect.acquireRelease(
        Effect.sync(() => app.on('browser-window-focus', onFocus)),
        () => Effect.sync(() => app.off('browser-window-focus', onFocus)),
      );
    }),
  };
}

/**
 * Follow every open project's view for the process lifetime. The first view
 * of a project only records it, so reopening projects at launch or a project
 * opening later notifies nothing.
 */
export const followDesktopAttention = Effect.fnUntraced(function* (
  projects: DesktopProjectRegistry,
  port: DesktopAttentionPort,
) {
  const shown = () => SubscriptionRef.getUnsafe(projects.state).activeKey;
  // The projects with a view to follow. The registry replaces its list on
  // open and close.
  const openProjects = SubscriptionRef.changes(projects.state).pipe(
    Stream.changesWith((a, b) => a.projects === b.projects),
    Stream.map((state) => [projects.fallback(), ...state.projects]),
  );
  // The badge is the requests the open projects' views hold now.
  const badge = openProjects.pipe(
    Stream.switchMap((open) =>
      Stream.zipLatestAll(
        ...open.map((project) =>
          project.session.view.changes.pipe(
            Stream.map((view) => attentionOf(view).requests.length),
            Stream.changes,
          ),
        ),
      ),
    ),
    Stream.map((counts) => Num.sumAll(counts)),
    Stream.changes,
    Stream.runForEach((count) => Effect.sync(() => port.setBadgeCount(count))),
  );
  /** One notification per view that brings news the user cannot see,
   *  replacing the project's last: its lines are every run that view asks
   *  about, its click the first. */
  const announce = (project: DesktopProject) =>
    project.session.view.changes.pipe(
      Stream.zipWithPrevious,
      Stream.runForEach(([previous, view]) =>
        Effect.sync(() => {
          const seen = shown() === project.key && port.windowFocused();
          const { arrived, finished } = attentionOf(
            view,
            seen ? undefined : Option.getOrUndefined(previous),
          );
          const notices: { readonly runId: RunId; readonly line: string }[] =
            [];
          for (const { runId } of arrived) {
            const run = runViewOf(view, runId);
            if (run === undefined || notices.some((n) => n.runId === runId))
              continue;
            notices.push({
              runId,
              line: runAttentionLine(run, 'waitingOnUser'),
            });
          }
          // A child's ending is its parent's news.
          for (const run of finished) {
            if (run.parentId !== null) continue;
            notices.push({
              runId: run.id,
              line: runAttentionLine(run, runStatusKey(run)),
            });
          }
          const first = notices[0];
          if (first !== undefined) {
            port.notify({
              title: project.display.name,
              body: notices.map((notice) => notice.line).join('\n'),
              key: project.key,
              runId: first.runId,
            });
          }
        }),
      ),
    );
  // One announcer per open project, from its opening to its close: a closed
  // project's session can still publish while it drains, to nobody.
  const announcers = yield* FiberMap.make<DesktopProject, void, never>();
  const follow = Stream.runForEach(openProjects, (open) =>
    Effect.gen(function* () {
      for (const [project] of Array.from(announcers)) {
        if (open.includes(project)) continue;
        yield* FiberMap.remove(announcers, project);
        port.dismiss(project.key);
      }
      for (const project of open)
        yield* FiberMap.run(announcers, project, announce(project), {
          onlyIfMissing: true,
        });
    }),
  );
  const dismissShown = Effect.sync(() => port.dismiss(shown()));
  yield* Effect.all(
    [
      badge,
      follow,
      FiberMap.join(announcers),
      // Selecting a project, or coming back to the window, is looking at it.
      Stream.runForEach(SubscriptionRef.changes(projects.state), () =>
        port.windowFocused() ? dismissShown : Effect.void,
      ),
      Stream.runForEach(port.focused, () => dismissShown),
    ],
    { concurrency: 'unbounded', discard: true },
  );
}, Effect.scoped);
