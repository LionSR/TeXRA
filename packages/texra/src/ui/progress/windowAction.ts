// Local imports - shared webview
import { commandCatalogById } from '@texra/shared/commands/catalog';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import type { ActionMenuItem } from '@ui/wa/actionMenu';

/**
 * The view's window action, decided by where the view is placed: the sidebar
 * opens in an editor tab, an editor tab goes back to the sidebar. The task
 * drawer's footer shows it alone; `from` is the element the request leaves
 * from.
 */
export function windowAction(
  placement: 'sidebar' | 'editor',
  from: EventTarget,
): ActionMenuItem {
  if (placement === 'editor') {
    return {
      icon: 'backward-step',
      label: 'Back to sidebar',
      activate: () =>
        from.dispatchEvent(SessionUiEvents.host({ kind: 'popBack' })),
    };
  }
  return {
    icon: 'picture-in-picture',
    label: commandCatalogById['texra.openProgressViewInTab'].title,
    activate: () =>
      from.dispatchEvent(SessionUiEvents.host({ kind: 'popOut' })),
  };
}

/** The shell's own items, last in the header's one menu: where the view
 *  opens, and Settings. */
export function shellActions(
  placement: 'sidebar' | 'editor',
  from: EventTarget,
): ActionMenuItem[] {
  const settings = commandCatalogById['texra.showDashboard'];
  return [
    windowAction(placement, from),
    {
      icon: ACTION_ICON.settings,
      label: settings.shortTitle ?? settings.title,
      activate: () =>
        from.dispatchEvent(SessionUiEvents.host({ kind: 'openSettings' })),
    },
  ];
}
