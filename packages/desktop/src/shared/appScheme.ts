/** The app's own URL scheme, which the main process answers
 *  (`serveAppScheme`). Chromium lets a page loaded from disk read any local
 *  file, and compiles its code again at every launch. */
export const APP_SCHEME = 'texra';
export const APP_ORIGIN = `${APP_SCHEME}://app`;
export const PDF_ORIGIN = `${APP_SCHEME}://pdf`;

const FILE = 'file://';

/** The URL a frame loads the PDF at a `file:` URL from: what follows
 *  `file://`, a network share's server included, is its path. */
export const pdfFrameUrl = (fileUrl: string): string =>
  `${PDF_ORIGIN}/${new URL(fileUrl).href.slice(FILE.length)}`;

/** The `file:` URL behind a {@link pdfFrameUrl}, or `undefined` for any
 *  other URL. */
export const pdfOfFrame = (url: string): string | undefined =>
  url.startsWith(`${PDF_ORIGIN}/`)
    ? `${FILE}${url.slice(PDF_ORIGIN.length + 1)}`
    : undefined;
