// Compiled PDFs as workbench tabs: one `<iframe>` per open PDF, kept mounted
// across tab switches like the editor and terminal surfaces, so the viewer's
// scroll position and zoom survive a layout change.

import { nothing, render } from 'lit';

import { filePathOfFileUrl } from '@texra-ai/worldline/schemas';

import { renderNotice } from '@ui/wa/notice';
import { pdfFrameUrl } from '../shared/appScheme';
import type { WorkbenchTabOf } from '../shared/desktopShellState';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';

interface PdfView {
  readonly element: HTMLElement;
  readonly frame: HTMLIFrameElement;
  readonly notice: HTMLElement;
}

export function createPdfPane(options: {
  /** Hands the PDF at `path` to the OS's default application. The window
   *  shows a failure itself, so the pane hears nothing back. */
  openExternally(path: string): void;
}) {
  const views = new Map<string, PdfView>();

  /** Says why the PDF did not load, in place of the frame, which has nothing
   *  to show; `undefined` shows the frame again. */
  function report(view: PdfView, failure: string | undefined): void {
    view.frame.hidden = failure !== undefined;
    render(
      failure === undefined
        ? nothing
        : renderNotice({ tone: 'danger', role: 'alert', body: failure }),
      view.notice,
    );
  }

  function load(view: PdfView, tab: WorkbenchTabOf<'pdf'>): void {
    report(view, undefined);
    view.frame.dataset.build = String(tab.build);
    view.frame.src = pdfFrameUrl(tab.target);
  }

  /** The pane for a `pdf` tab, created on first render of that tab and
   *  reloaded when the tab names another build: a rebuild keeps the URL. */
  function elementFor(tab: WorkbenchTabOf<'pdf'>): HTMLElement {
    const existing = views.get(tab.id);
    if (existing) {
      if (existing.frame.dataset.build !== String(tab.build))
        load(existing, tab);
      return existing.element;
    }
    const element = document.createElement('div');
    element.className = 'shell-workbench-pdf';
    const notice = document.createElement('div');
    notice.className = 'desktop-editor-notice';
    // An `<iframe>`, not `<webview>`: `<webview>` needs `webviewTag: true`
    // in webPreferences, which the window does not enable.
    const frame = document.createElement('iframe');
    frame.classList.add('shell-workbench-pdf-frame');
    frame.setAttribute('title', tab.title);
    // No `sandbox` attribute: Chromium does not start its PDF viewer in a
    // sandboxed frame, whatever tokens the attribute carries, and fails the
    // load with ERR_BLOCKED_BY_CLIENT. The viewer and the PDF's content run
    // in two other processes, and the preload's API exists in the window's
    // main frame only. The frame's own document is the page Chromium wraps
    // around a PDF, of an origin other than the app page's (`PDF_ORIGIN`).
    const view: PdfView = { element, frame, notice };
    // The tab's URL is a `file:` URL of a PDF (`PdfUrlSchema`); one whose
    // percent-escapes do not decode names no path.
    const path = filePathOfFileUrl(tab.target) ?? '';
    const footer = document.createElement('footer');
    render(
      renderLabeledActionButton({
        text: 'Open externally',
        icon: ACTION_ICON.openExternal,
        kind: 'ghost',
        className: 'is-compact',
        onClick: () => options.openExternally(path),
      }),
      footer,
    );
    element.append(notice, frame, footer);
    views.set(tab.id, view);
    load(view, tab);
    return element;
  }

  return {
    elementFor,

    /** The window could not load the PDF at `pdfUrl`: every tab showing it
     *  says so in place of the viewer, until a rebuild reloads it. */
    reportLoadFailure(pdfUrl: string, reason: string): void {
      for (const view of views.values()) {
        if (view.frame.src === pdfFrameUrl(pdfUrl))
          report(view, `Could not load ${view.frame.title}. ${reason}`);
      }
    },

    dispose(tabId: string): void {
      const view = views.get(tabId);
      if (!view) return;
      view.frame.removeAttribute('src');
      views.delete(tabId);
    },
  };
}
