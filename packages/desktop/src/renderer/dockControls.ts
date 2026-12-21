import { html, nothing, render } from 'lit';

import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import {
  actionMenu,
  renderActionMenu,
  type ActionMenuItem,
} from '@ui/wa/actionMenu';
import { waIcon } from '@ui/wa/webAwesomeIcons';

import {
  WORKBENCH_KIND_META,
  type BareWorkbenchKind,
  type WorkbenchTab,
} from '../shared/desktopShellState';
import type {
  DockviewApi,
  DockviewGroupPanel,
  IDockviewPanel,
  ITabRenderer,
} from 'dockview';

/** The kinds a group's menu opens beside its tabs. */
const GROUP_OPEN_KINDS = [
  'agent',
  'files',
  'terminal',
  'logs',
] as const satisfies readonly BareWorkbenchKind[];

/** Where a tab's menu moves it into a new group. */
const TAB_MOVE_POSITIONS = ['left', 'right', 'top', 'bottom'] as const;

interface DockActions {
  api(): DockviewApi;
  tab(id: string): WorkbenchTab | undefined;
  isDirty(id: string): boolean;
  open(kind: BareWorkbenchKind, group?: DockviewGroupPanel): void;
  close(id: string): void;
}

/** What closing a pane reads, in its menu and on an empty pane. */
export const CLOSE_PANE_LABEL = 'Close pane';

/** Close every tab of `group`, each asking about unsaved changes, then the
 *  group itself once it is empty. */
export function closePane(group: DockviewGroupPanel, actions: DockActions) {
  for (const panel of [...group.panels]) actions.close(panel.id);
  if (actions.api().groups.includes(group) && group.panels.length === 0)
    actions.api().removeGroup(group);
}

/** Group operations use the same menu and control skin as the rest of the app. */
export function dockGroupActions(
  group: DockviewGroupPanel,
  actions: DockActions,
) {
  const element = document.createElement('div');
  element.className = 'shell-dock-actions';
  function split(direction: 'right' | 'below') {
    const active = group.activePanel;
    if (active && group.panels.length > 1) {
      active.api.moveTo({
        group,
        position: direction === 'below' ? 'bottom' : 'right',
      });
    } else {
      actions.api().addGroup({ referenceGroup: group, direction });
    }
  }
  const draw = () => {
    const items: readonly ActionMenuItem[] = [
      ...GROUP_OPEN_KINDS.map((kind) => ({
        icon: WORKBENCH_KIND_META[kind].icon,
        label: WORKBENCH_KIND_META[kind].label,
        activate: () => actions.open(kind, group),
      })),
      {
        label: 'Split right',
        dividerBefore: true,
        activate: () => split('right'),
      },
      { label: 'Split down', activate: () => split('below') },
      {
        label: group.api.isMaximized() ? 'Restore pane' : 'Maximize pane',
        activate: () => {
          if (group.api.isMaximized()) group.api.exitMaximized();
          else group.api.maximize();
        },
      },
      {
        label: CLOSE_PANE_LABEL,
        dividerBefore: true,
        activate: () => closePane(group, actions),
      },
    ];
    render(
      renderActionMenu({
        trigger: {
          id: `dock-pane-actions-${group.id}`,
          icon: ACTION_ICON.more,
          label: 'Pane actions',
        },
        items,
      }),
      element,
    );
  };
  return {
    element,
    init() {
      draw();
      element.addEventListener('wa-show', draw);
    },
    dispose() {
      element.removeEventListener('wa-show', draw);
      render(nothing, element);
    },
  };
}

/** The tab keeps title and close control in separate, non-overlapping columns. */
export function dockTab(id: string, actions: DockActions): ITabRenderer {
  const element = document.createElement('div');
  element.className = 'shell-dock-tab';
  element.dataset.tabId = id;
  // Dockview positions groups with transforms, which turn a fixed descendant
  // into group-relative coordinates. The pointer anchor must live at the root.
  const menuRoot = document.createElement('div');
  menuRoot.className = 'shell-dock-context-root';
  let panel: IDockviewPanel | undefined;
  let titleSubscription: { dispose(): void } | undefined;
  function draw() {
    panel = actions.api().getPanel(id);
    const tab = actions.tab(id);
    if (!tab) return;
    element.dataset.kind = tab.kind;
    render(
      html`
        ${waIcon(WORKBENCH_KIND_META[tab.kind].icon)}
        <span
          class="shell-dock-tab-label truncate"
          title=${'target' in tab ? tab.target : tab.title}
          >${tab.title}</span
        >
        ${
          actions.isDirty(id)
            ? html`<span
                class="unsaved-dot"
                role="img"
                aria-label="Unsaved changes"
              ></span>`
            : nothing
        }
        <span
          class="shell-dock-tab-close"
          @pointerdown=${(event: Event) => event.stopPropagation()}
          @click=${(event: Event) => event.stopPropagation()}
        >
          ${renderIconActionButton({
            id: `dock-tab-close-${id}`,
            icon: ACTION_ICON.dismiss,
            label: `Close ${tab.title}`,
            kind: 'ghost',
            className: 'is-compact',
            onClick: () => actions.close(id),
          })}
        </span>
      `,
      element,
    );
  }
  function drawMenu() {
    panel = actions.api().getPanel(id);
    const groups = actions
      .api()
      .groups.filter((group) => group !== panel?.group);
    const alone = panel?.group.panels.length === 1;
    const moveToNewGroup = (
      position: (typeof TAB_MOVE_POSITIONS)[number],
      label: string,
    ) => ({
      label,
      activate: () => {
        if (panel) panel.api.moveTo({ group: panel.group, position });
      },
    });
    const menu = actionMenu([
      // The only tab of its pane has nothing to split away from.
      ...(alone
        ? []
        : [
            moveToNewGroup('right', 'Move right'),
            moveToNewGroup('bottom', 'Move down'),
            moveToNewGroup('left', 'Move left'),
            moveToNewGroup('top', 'Move up'),
          ]),
      ...groups.map((group, index) => ({
        label: `Move to ${group.activePanel?.title ?? `empty pane ${index + 1}`}`,
        dividerBefore: index === 0,
        activate: () => panel?.api.moveTo({ group }),
      })),
      {
        label: 'Close tab',
        dividerBefore: true,
        activate: () => actions.close(id),
      },
    ]);
    render(
      html`
        <wa-dropdown
          class="shell-dock-tab-menu"
          placement="bottom-start"
          distance="0"
          @wa-select=${menu.onSelect}
        >
          <span slot="trigger" class="shell-dock-menu-anchor"></span>
          ${menu.items}
        </wa-dropdown>
      `,
      menuRoot,
    );
  }
  element.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    for (const other of document.querySelectorAll<
      HTMLElement & { open: boolean }
    >('.shell-dock-tab-menu[open]')) {
      other.open = false;
    }
    drawMenu();
    if (!menuRoot.isConnected) document.body.append(menuRoot);
    const menu = menuRoot.querySelector<HTMLElement & { open: boolean }>(
      'wa-dropdown',
    );
    const anchor = menuRoot.querySelector<HTMLElement>(
      '.shell-dock-menu-anchor',
    );
    if (menu && anchor) {
      anchor.style.left = `${event.clientX}px`;
      anchor.style.top = `${event.clientY}px`;
      menu.open = true;
    }
  });
  element.addEventListener('auxclick', (event) => {
    if (event.button !== 1) return;
    event.preventDefault();
    event.stopPropagation();
    actions.close(id);
  });
  return {
    element,
    init(params) {
      panel = params.containerApi.getPanel(id);
      titleSubscription = params.api.onDidTitleChange(draw);
      draw();
    },
    update: draw,
    dispose() {
      titleSubscription?.dispose();
      render(nothing, element);
      render(nothing, menuRoot);
      menuRoot.remove();
    },
  };
}
