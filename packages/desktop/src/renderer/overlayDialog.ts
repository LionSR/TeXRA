import { render } from 'lit';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import type WaDialog from '@awesome.me/webawesome/dist/components/dialog/dialog.js';

/**
 * Shared scaffolding for the desktop's imperative `wa-dialog` overlays
 * (Settings, prompt, discard): one shell — `withoutHeader` / `lightDismiss` /
 * `aria-label`, a titled header with an aligned close button, and the
 * `appRoot.append` — so each overlay owns only its content and behavior.
 * Every shell carries the one `desktop-overlay` class family; `prefix` names
 * the overlay for its own layout and for tests.
 */
interface OverlayDialogOptions {
  appRoot: HTMLElement;
  /** Derives the dialog's `${prefix}-overlay` and its `${prefix}-close`. */
  prefix: string;
  closeLabel: string;
  /** The overlay's content element (settings view, prompt form). */
  content: HTMLElement;
  /** Wraps `content` in a titled `<section>` header shell. */
  title: string;
}

interface OverlayDialogHandle {
  dialog: WaDialog;
  titleEl: HTMLElement;
}

/** Build a closed wa-dialog shell with shared chrome and append it to `appRoot`. */
export function createOverlayDialog(
  options: OverlayDialogOptions,
): OverlayDialogHandle {
  const { prefix } = options;
  const dialog = document.createElement('wa-dialog');
  dialog.classList.add('desktop-overlay', `${prefix}-overlay`);
  dialog.withoutHeader = true;
  dialog.lightDismiss = false;
  dialog.setAttribute('aria-label', options.title);

  const body = document.createElement('section');
  body.classList.add('desktop-overlay-body');
  const header = document.createElement('header');
  header.classList.add('desktop-overlay-header');
  const titleEl = document.createElement('h2');
  titleEl.classList.add('desktop-overlay-title');
  titleEl.textContent = options.title;
  header.append(titleEl);
  // Rendered in place, after the title: the button's tooltip is its
  // sibling, so the template renders into the header itself.
  render(
    renderIconActionButton({
      id: `${prefix}-close`,
      icon: ACTION_ICON.dismiss,
      label: options.closeLabel,
      size: 's',
      className: `${prefix}-close focus-ring-inset`,
      onClick: () => {
        dialog.open = false;
      },
    }),
    header,
  );
  body.append(header, options.content);
  dialog.append(body);

  options.appRoot.append(dialog);
  return { dialog, titleEl };
}
