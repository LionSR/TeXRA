import '@ui/styles/documentStyles';
import './shell.css';

import { runViewOf, toErrorMessage } from '@texra-ai/worldline/schemas';
import { Effect } from 'effect';
import { render } from 'lit';
import '@ui/wa';
import { renderEmptyState } from '@ui/wa/emptyState';
import 'katex/dist/katex.min.css';
import { mountProgressWebview } from '@ui/progress/progressWebview';
import { ProgressApp } from '@ui/progress/ProgressApp';
import { formatLoopPositionLabel, statusGlyph } from '@ui/copy/runStatus';

import type { KeyValueStore } from '@ui/progress/PersistedState';
import { trace, traceClient } from './traceHostBridge';
import { tracePositions, type TracePosition } from './traceFrames';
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
function installScrubber(
  loaded: TraceDocument,
  remount: (cut: number | null) => void,
): void {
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
    remount(index === last ? null : (positions[index]?.commit ?? null));
  });
  scrubber.hidden = false;
}

const app = document.querySelector('progress-app');
if (!(app instanceof ProgressApp))
  throw new Error('The trace viewer HTML carries no <progress-app>');
const cancelLoad = Effect.runCallback(
  trace.pipe(
    Effect.match({
      onFailure(error) {
        console.error('[trace-viewer] failed to load trace', error);
        renderLoadError(error);
      },
      onSuccess(loaded) {
        // Keep the user's view choices across cuts. Each cut starts a fresh
        // session view of the same document, including the first one.
        const state = new Map<string, unknown>();
        const storage: KeyValueStore = {
          get: (key) => state.get(key),
          update(key, value) {
            if (value === undefined) state.delete(key);
            else state.set(key, value);
          },
        };
        let current = app;
        const mount = (cut: number | null) =>
          mountProgressWebview(
            current,
            { storage, client: traceClient(loaded, cut) },
            // The page is named as the run's tab is, so browser tabs can
            // tell exported traces apart.
            ({ view$ }) => {
              const run = runViewOf(view$.get().listing, loaded.runId);
              if (run) document.title = `Trace: ${run.title}`;
            },
          );
        let unmount = mount(null);
        installScrubber(loaded, (cut) => {
          unmount();
          const fresh = current.cloneNode(false);
          if (!(fresh instanceof ProgressApp))
            throw new Error('A cloned <progress-app> is a ProgressApp');
          current.replaceWith(fresh);
          current = fresh;
          unmount = mount(cut);
        });
      },
    }),
  ),
);
window.addEventListener('pagehide', () => cancelLoad(), { once: true });
