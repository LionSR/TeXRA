import { Schema } from 'effect';

// IPC for the PDF workbench tab.

export const DESKTOP_PDF_COMMANDS = Object.freeze({
  SHOW_PDF: 'desktop:showPdf',
  LOAD_FAILED: 'desktop:pdfLoadFailed',
} as const);

/** A `file:` URL of a PDF: all a PDF tab's frame may show, whether a message
 *  brings it or a saved layout restores it. */
export const PdfUrlSchema = Schema.String.check(
  Schema.makeFilter(
    (url) => {
      const parsed = URL.parse(url);
      if (parsed?.protocol !== 'file:') return 'Not a file: URL';
      return parsed.pathname.toLowerCase().endsWith('.pdf')
        ? undefined
        : 'Not a PDF';
    },
    { message: 'a file: URL of a PDF' },
  ),
);

export const DesktopShowPdfMessageSchema = Schema.Struct({
  session: Schema.NonEmptyString,
  command: Schema.Literal(DESKTOP_PDF_COMMANDS.SHOW_PDF),
  title: Schema.String,
  pdfUrl: PdfUrlSchema,
  /** The host's count of the builds it has shown, which tells an open tab to
   *  reload the same URL. */
  build: Schema.Number,
});

/** A PDF frame the window could not load: the frame gives the renderer no
 *  failure event, so the main process names the URL and the reason. */
export const DesktopPdfLoadFailedMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PDF_COMMANDS.LOAD_FAILED),
  pdfUrl: PdfUrlSchema,
  reason: Schema.String,
});
