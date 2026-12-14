// What the desktop tells the user about projects they are not looking at: the
// dock badge counts the requests this window can answer across the open
// projects (`attentionOf`), and a new one, or a top-level run whose turn finishes,
// where the user cannot see it raises one OS notification that leads back to
// its run.

import { app, Notification, type BrowserWindow } from 'electron';
import {
  Effect,
  Option,
  Number as Num,
  Queue,
  Stream,
  SubscriptionRef,
} from 'effect';

import { attentionOf } from '@texra-ai/worldline/schemas';
import { runAttentionLine, runStatus } from '@ui/copy/runStatus';

import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';
import type { SessionView, RunId } from '@texra-ai/worldline/schemas';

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

// Each project's one live notification, held so its click can still be
// delivered (one the collector reclaims cannot deliver it). A newer one for
// the project replaces it, and looking at the project dismisses it: the OS
// does not promise a `close`, so at most one per open project is ever held.
const liveNotifications = new Map<string, Notification>();

/** The port over Electron: the app icon's badge and the OS notification
 *  centre, clicks leading back through `reveal`. */
export function electronAttentionPort(options: {
  window(): BrowserWindow | null;
  reveal(key: string, runId: RunId): void;
}): DesktopAttentionPort {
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
  // One count per open project. Its session can still publish while it
  // drains after a close, so each opening gets its own entry.
  const pending = new Map<DesktopProject, number>();
  const refreshBadge = () => port.setBadgeCount(Num.sumAll(pending.values()));
  const observe = (
    project: DesktopProject,
    view: SessionView,
    previous: SessionView | undefined,
  ) =>
    Effect.sync(() => {
      const count = pending.get(project);
      if (count === undefined) return;
      const seen =
        SubscriptionRef.getUnsafe(projects.state).activeKey === project.key &&
        port.windowFocused();
      const { requests, arrived, finished } = attentionOf(
        view,
        seen ? undefined : previous,
      );
      if (count !== requests.length) {
        pending.set(project, requests.length);
        refreshBadge();
      }
      if (arrived.length === 0 && finished.length === 0) return;
      // One notification per update, replacing the project's last: its
      // lines are every run this update asks about, its click the first.
      const notices: { readonly runId: RunId; readonly line: string }[] = [];
      for (const { runId } of arrived) {
        const run = view.runs.get(runId);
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
          line: runAttentionLine(run, runStatus(run).key),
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
    });
  const dismissActive = Effect.sync(() => {
    port.dismiss(SubscriptionRef.getUnsafe(projects.state).activeKey);
  });
  const follow = SubscriptionRef.changes(projects.state).pipe(
    // Selecting a project only dismisses its notification. The registry
    // replaces the project list on open and close.
    Stream.tap(() => (port.windowFocused() ? dismissActive : Effect.void)),
    Stream.changesWith((a, b) => a.projects === b.projects),
    Stream.mapEffect(({ projects: open }) =>
      Effect.sync(() => {
        const added = new Set([projects.fallback(), ...open]);
        let removed = 0;
        for (const [project, count] of pending) {
          if (added.delete(project)) continue;
          pending.delete(project);
          port.dismiss(project.key);
          removed += count;
        }
        if (removed > 0) refreshBadge();
        for (const project of added) pending.set(project, 0);
        return added;
      }),
    ),
    Stream.flattenIterable,
    // Each view ends with its project, independently of other projects.
    Stream.mapEffect(
      (project) =>
        project.session.view.changes.pipe(
          Stream.zipWithPrevious,
          Stream.runForEach(([previous, view]) =>
            observe(project, view, Option.getOrUndefined(previous)),
          ),
        ),
      { concurrency: 'unbounded', unordered: true },
    ),
    Stream.runDrain,
  );
  yield* Effect.all(
    [follow, Stream.runForEach(port.focused, () => dismissActive)],
    {
      concurrency: 'unbounded',
      discard: true,
    },
  );
});
