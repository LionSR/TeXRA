/**
 * The items of a `<wa-dropdown>` of actions, and the one `@wa-select`
 * handler that runs the picked one. Each item carries what it does, so an
 * item is written once: the dropdown names items by position, and nothing
 * decodes a value string back into an action. A menu behind an icon button
 * is `renderActionMenu`, which owns the dropdown and the trigger's hint.
 */

// Third-party imports
import { html, nothing, type TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { WaSelectEvent } from '@awesome.me/webawesome/dist/events/events.js';

// Local imports
import { renderActionButtonParts } from './actionButtons';
import type { IconName } from './iconNames';
import { waIcon } from './webAwesomeIcons';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/divider/divider.js';
import '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
import WaDropdownItem from '@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js';

/** One action in a dropdown menu. */
export interface ActionMenuItem {
  readonly icon?: IconName;
  readonly label: string;
  readonly variant?: 'danger';
  /** A divider separates this item from the ones above it. */
  readonly dividerBefore?: boolean;
  readonly disabled?: boolean;
  /** The item is one choice of a set and shows whether it is the chosen
   *  one. Absent, the item is a plain action. */
  readonly checked?: boolean;
  /** The action focuses something of its own (an inline rename field), so
   *  it starts once the dropdown has hidden and moved focus back. */
  readonly focusesOwn?: boolean;
  readonly activate: () => void;
}

/**
 * Runs `then` once the dropdown that fired `event` has finished hiding.
 * Until then the dropdown still moves focus: to its trigger on select, and
 * to its first item when the pick cut its opening animation short. An action
 * that focuses something of its own (an inline rename input that commits on
 * blur) starts here, or those moves blur it shut.
 */
function afterDropdownHides(event: Event, then: () => void): void {
  const dropdown = event.currentTarget;
  if (!(dropdown instanceof HTMLElement)) return then();
  const onHidden = (hidden: Event): void => {
    // A tooltip inside the dropdown bubbles its own `wa-after-hide`.
    if (hidden.target !== dropdown) return;
    dropdown.removeEventListener('wa-after-hide', onHidden);
    then();
  };
  dropdown.addEventListener('wa-after-hide', onHidden);
}

/** The dropdown's items, and the handler its `@wa-select` binds. */
export function actionMenu(items: readonly ActionMenuItem[]): {
  readonly items: TemplateResult;
  readonly onSelect: (event: WaSelectEvent) => void;
} {
  return {
    items: html`${items.map(
      (item, index) =>
        html`${item.dividerBefore ? html`<wa-divider></wa-divider>` : nothing}<wa-dropdown-item
            value=${index}
            variant=${item.variant ?? nothing}
            type=${item.checked === undefined ? nothing : 'checkbox'}
            .checked=${live(item.checked ?? false)}
            ?disabled=${item.disabled ?? false}
            >${item.icon ? waIcon(item.icon, { slot: 'icon' }) : nothing}${item.label}</wa-dropdown-item
          >`,
    )}`,
    onSelect: (event) => {
      const { item: picked } = event.detail;
      const item =
        picked instanceof WaDropdownItem
          ? items[Number(picked.value)]
          : undefined;
      if (item === undefined) return;
      if (item.focusesOwn) afterDropdownHides(event, item.activate);
      else item.activate();
    },
  };
}

interface ActionMenuOptions {
  /** The icon button that opens the menu. Its `wa-tooltip` is rendered
   *  after the dropdown: inside it, the hint would sit in the closed menu and
   *  never show. */
  readonly trigger: {
    readonly id: string;
    readonly icon: IconName;
    readonly label: string;
  };
  readonly items: readonly ActionMenuItem[];
  readonly className?: string;
  /** Above the button where it stands at the window's foot. */
  readonly placement?: 'top-end';
}

/** A menu of actions behind an icon button, opening from its end edge. */
export function renderActionMenu({
  trigger,
  items,
  className,
  placement,
}: ActionMenuOptions): TemplateResult {
  const menu = actionMenu(items);
  const button = renderActionButtonParts({ ...trigger, slot: 'trigger' });
  return html`<wa-dropdown
      class=${className ?? nothing}
      placement=${placement ?? 'bottom-end'}
      @wa-select=${menu.onSelect}
      >${button.button}${menu.items}</wa-dropdown
    >${button.tooltip}`;
}
