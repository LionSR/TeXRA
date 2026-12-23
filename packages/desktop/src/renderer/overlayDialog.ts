import '@awesome.me/webawesome/dist/components/dialog/dialog.js';
import type WaDialog from '@awesome.me/webawesome/dist/components/dialog/dialog.js';

/**
 * A closed `wa-dialog` in the desktop's one dialog look (`.desktop-overlay`
 * in styles.css). Web Awesome draws its title, its close button and the row
 * of the buttons slotted as `footer`. `name` is the class that tells one
 * dialog from another.
 */
export function createOverlayDialog(name: string, title: string): WaDialog {
  const dialog = document.createElement('wa-dialog');
  dialog.classList.add('desktop-overlay', name);
  dialog.label = title;
  return dialog;
}
