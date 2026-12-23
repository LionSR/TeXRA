/**
 * Previews up to 1.0.0-preview.12 loaded the page from disk, so Chromium keeps
 * what it saved (unsent drafts, the theme, the layout) under `file://`, where
 * the page of the app's own scheme cannot read it. This copies it over, once
 * for each profile. Delete this module, its call and its test once nobody
 * updates from those previews.
 */
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { Effect } from 'effect';
import { app, protocol, session, WebContentsView } from 'electron';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { APP_ORIGIN, APP_SCHEME } from '../shared/appScheme.js';

/** What `script` answers in an empty page of `url`, whose scheme nothing else
 *  may be loading from meanwhile. */
const inEmptyPage = (
  view: WebContentsView,
  scheme: string,
  url: string,
  script: string,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() =>
      protocol.handle(
        scheme,
        () => new Response('', { headers: { 'content-type': 'text/html' } }),
      ),
    ),
    () =>
      Effect.tryPromise(() => view.webContents.loadURL(url)).pipe(
        Effect.andThen(
          Effect.tryPromise(() => view.webContents.executeJavaScript(script)),
        ),
      ),
    () => Effect.sync(() => protocol.unhandle(scheme)),
  );

const copyPageState = Effect.acquireUseRelease(
  // A view, not a window: the last window's close would quit the app.
  Effect.sync(() => new WebContentsView()),
  (view) =>
    Effect.gen(function* () {
      const saved: string = yield* inEmptyPage(
        view,
        'file',
        'file:///',
        'JSON.stringify(Object.entries(localStorage))',
      );
      // What the page has saved since is newer.
      yield* inEmptyPage(
        view,
        APP_SCHEME,
        `${APP_ORIGIN}/`,
        `for (const [key, value] of ${saved})
           if (localStorage.getItem(key) === null)
             localStorage.setItem(key, value);`,
      );
      session.defaultSession.flushStorageData();
    }),
  (view) => Effect.sync(() => view.webContents.close()),
);

/** Runs before the page loads, which reads its state as it starts, and before
 *  the app's scheme is served. The old copy stays where it is. */
export const carryPageState = Effect.gen(function* () {
  const profile = app.getPath('userData');
  const carried = join(profile, 'page-state-carried');
  if (existsSync(carried)) return;
  // A new profile has saved nothing yet.
  if (existsSync(join(profile, 'Local Storage')))
    yield* copyPageState.pipe(Effect.timeout('5 seconds'));
  yield* Effect.try(() => writeFileSync(carried, ''));
}).pipe(
  Effect.catch((error) =>
    Effect.logWarning(
      "Could not carry over the earlier version's drafts, theme and layout; the next launch tries again",
    ).pipe(Effect.annotateLogs({ data: error })),
  ),
  withLogChannel('desktop'),
);
