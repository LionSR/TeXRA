import '@ui/styles/documentStyles';
import './shell.css';

// The page-local host installs at module evaluation, before the progress
// bundle resolves its bridge: modules evaluate in import order, and the
// progress bundle reads the bridge as it loads, so this bare import comes
// before every bundle import (`import/order` leaves bare imports where they
// are). The shell then mounts on the `<progress-app data-session>` the HTML
// carries, as in every host. This page owns the mount (rather than the
// bundle's entry) because the scrubber remounts it: a fresh shell is a fresh
// client, and the bridge answers it at the new cut.
import './traceHostBridge';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { render } from 'lit';
import '@ui/wa';
import { renderEmptyState } from '@ui/wa/emptyState';
import 'katex/dist/katex.min.css';
import { mountProgressWebview } from '@ui/progress/progressWebview';
import { ProgressApp } from '@ui/progress/ProgressApp';
import { formatLoopPositionLabel, statusGlyph } from '@ui/copy/runStatus';

import { setTraceCut, trace } from './traceHostBridge';
import {
  traceDisplayName,
  tracePositions,
  type TracePosition,
} from './traceFrames';
import type { TraceDocument } from '@texra-ai/worldline/schemas';

/**
 * Last-resort error surface for a trace that fails to load or parse. A
 * static export opened from file:// has no devtools audience, so the
 * console.error alone would leave a permanently blank page with no recovery
 * hint: render the underlying schema or fetch message in the shell's place.
 */
function renderLoadError(err: unknown): void {
  const errorRegion = document.createElement('div');
  errorRegion.className = 'trace-viewer-error';
  errorRegion.setAttribute('role', 'alert');
  render(
    renderEmptyState({
      icon: statusGlyph({ tone: 'danger' }),
      title: 'Unable to load trace',
      body: toErrorMessage(err),
      headingTag: 'h1',
    }),
    errorRegion,
  );
  document.querySelector('progress-app')?.replaceWith(errorRegion);
}

/** One `run.position` row, as the slider's readout spells it: where the
 *  loop stands, and the row's own turn. */
function positionLabel(position: TracePosition): string {
  const { at, turn } = position.payload;
  const where = formatLoopPositionLabel(turn);
  return `${at}${where ? ` (${where})` : ''}`;
}

/**
 * The scrubber over the run's `run.position` rows: a position slider whose
 * change remounts the shell, so the session view is read at that position. The
 * last position is the whole document, which is what a fresh page shows.
 */
function installScrubber(loaded: TraceDocument, remount: () => void): void {
  const scrubber = document.querySelector<HTMLElement>('.trace-scrubber');
  const slider = scrubber?.querySelector<HTMLInputElement>('input[type=range]');
  const readout = scrubber?.querySelector<HTMLOutputElement>('output');
  if (!scrubber || !slider || !readout) {
    throw new Error('The trace viewer HTML carries no scrubber');
  }
  const positions = tracePositions(loaded);
  const last = positions.length - 1;
  if (last < 0) return;
  const show = (index: number): void => {
    const position = positions[index];
    if (!position) return;
    readout.textContent = `Position ${index + 1} of ${last + 1}: ${positionLabel(position)}`;
  };
  slider.max = String(last);
  slider.value = String(last);
  show(last);
  slider.addEventListener('input', () => show(Number(slider.value)));
  slider.addEventListener('change', () => {
    const index = Number(slider.value);
    // The last position shows the whole document, the rows after it included.
    setTraceCut(index === last ? null : (positions[index]?.commit ?? null));
    remount();
  });
  scrubber.hidden = false;
}

const app = document.querySelector('progress-app');
if (!(app instanceof ProgressApp))
  throw new Error('The trace viewer HTML carries no <progress-app>');
let mounted = { app, unmount: mountProgressWebview(app) };

/** Replace the shell with a fresh one: a new client and session view. */
function remount(): void {
  mounted.unmount();
  const fresh = mounted.app.cloneNode(false);
  if (!(fresh instanceof ProgressApp))
    throw new Error('A cloned <progress-app> is a ProgressApp');
  mounted.app.replaceWith(fresh);
  mounted = { app: fresh, unmount: mountProgressWebview(fresh) };
}

trace.then(
  (loaded) => {
    // The title carries the run's identity once known, so browser tabs can
    // tell exported traces apart.
    document.title = `Trace: ${traceDisplayName(loaded)}`;
    installScrubber(loaded, remount);
  },
  (err: unknown) => {
    console.error('[trace-viewer] failed to load trace', err);
    renderLoadError(err);
  },
);
