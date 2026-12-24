import type { WebContents } from 'electron';

import { pdfOfFrame } from '../shared/appScheme.js';

/**
 * Whether a link a person clicks opens in their browser: any web address but
 * a Supabase project's, whose auth endpoints no page has a reason to link to.
 */
export function opensInBrowser(url: string): boolean {
  const parsed = URL.parse(url);
  return (
    (parsed?.protocol === 'https:' || parsed?.protocol === 'http:') &&
    !/(^|\.)supabase\.co\.?$/.test(parsed.hostname)
  );
}

/**
 * The window never navigates or opens a window of its own. A link that asks
 * for a window (a middle click, a `_blank` target) opens in the browser
 * through `openExternal`, which reports its own failure; a left click never
 * gets here, because the page sends it as `OPEN_LINK`.
 *
 * Only the page itself opens a PDF. The address of one may name a server, and
 * a live view that sent its frame there would tell that server what the
 * address says.
 */
export function installDesktopNavigationPolicy(
  webContents: WebContents,
  openExternal: (url: string) => void,
): void {
  webContents.setWindowOpenHandler(({ url }) => {
    if (opensInBrowser(url)) openExternal(url);
    return { action: 'deny' };
  });
  const block = (event: { preventDefault(): void }) => event.preventDefault();
  webContents.on('will-navigate', block);
  webContents.on('will-redirect', block);
  webContents.on('will-attach-webview', block);
  webContents.on('will-frame-navigate', (event) => {
    if (
      pdfOfFrame(event.url) !== undefined &&
      event.initiator !== webContents.mainFrame
    )
      event.preventDefault();
  });
}
