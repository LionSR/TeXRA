/**
 * One session for a sidebar, an editor tab or an exported trace.
 * Only the extension's webviews receive window messages.
 */
import { createSessionSurfaces, type SessionSurface } from './sessionSurfaces';
import type { ProgressApp } from './ProgressApp';

/**
 * Mount the shell on `app`. Returns the unmount: the window's listener and
 * the sessions released, as leaving the page does; a host that remounts (the
 * trace viewer's scrubber) calls it and mounts a fresh element. `onShow`
 * hears each change the shell shows.
 */
export function mountProgressWebview(
  app: ProgressApp,
  source: Parameters<typeof createSessionSurfaces>[0],
  onShow?: (session: SessionSurface) => void,
): () => void {
  const sessionKey = app.dataset.session;
  if (!sessionKey) {
    throw new Error('<progress-app> is missing its data-session key');
  }
  const sessions = createSessionSurfaces(source);
  // The extension sends only session messages to this window. A live view's
  // page can post here too: its sandboxed frame has no origin of its own.
  const receive = (event: MessageEvent): void => {
    if (event.origin !== 'null') sessions.receive(event.data);
  };
  if ('post' in source) window.addEventListener('message', receive);
  sessions.sync(sessionKey);
  const session = sessions.get(sessionKey);
  if (!session) throw new Error(`Session ${sessionKey} did not open`);

  const stopListening = sessions.listen(app, () => sessionKey);

  const show = (shown: SessionSurface): void => {
    app.showSession(shown);
    onShow?.(shown);
  };
  const stopFollowing = sessions.follow(() => sessionKey, show);
  show(session);

  const dispose = (): void => {
    window.removeEventListener('pagehide', dispose);
    window.removeEventListener('message', receive);
    stopListening();
    stopFollowing();
    sessions.dispose();
  };
  window.addEventListener('pagehide', dispose, { once: true });
  return dispose;
}
