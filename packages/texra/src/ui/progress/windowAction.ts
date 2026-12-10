// Local imports - shared webview
import { commandCatalogById } from '@texra/shared/commands/catalog';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import type { ActionMenuItem } from '@ui/wa/actionMenu';

/**
 * The view's window action, decided by where the view is placed: the sidebar
 * opens in an editor tab, an editor tab goes back to the sidebar. The shell
 * header's menu and the task drawer's footer both show it; `from` is the
 * element the request leaves from.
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
