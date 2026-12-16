/**
 * One session for a sidebar, an editor tab or an exported trace.
 * Only the extension's webviews receive window messages.
 */
import { createSessionSurfaces } from './sessionSurfaces';
import type { ProgressApp } from './ProgressApp';

/**
 * Mount the shell on `app`. Returns the unmount: the window's listener and
 * the sessions released, as leaving the page does; a host that remounts (the
 * trace viewer's scrubber) calls it and mounts a fresh element.
 */
export function mountProgressWebview(
  app: ProgressApp,
  source: Parameters<typeof createSessionSurfaces>[0],
): () => void {
  const sessionKey = app.dataset.session;
  if (!sessionKey) {
    throw new Error('<progress-app> is missing its data-session key');
  }
  const sessions = createSessionSurfaces(source);
  // The extension sends only session messages to this window.
  const receive = (event: MessageEvent): void => sessions.receive(event.data);
  if ('post' in source) window.addEventListener('message', receive);
  sessions.sync(sessionKey);
  const session = sessions.get(sessionKey);
  if (!session) throw new Error(`Session ${sessionKey} did not open`);

  const stopListening = sessions.listen(app, () => sessionKey);

  const stopFollowing = sessions.follow(
    () => sessionKey,
    (changed) => app.showSession(changed),
  );
  app.showSession(session);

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
