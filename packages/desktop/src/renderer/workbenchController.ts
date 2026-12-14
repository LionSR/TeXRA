import 'dockview/dist/styles/dockview.css';
import './dockStyles.css';
import {
  createDockview,
  type DockviewApi,
  type DockviewGroupPanel,
  type AddPanelPositionOptions,
} from 'dockview';
import { html, nothing, render } from 'lit';

import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderEmptyState } from '@ui/wa/emptyState';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';

import {
  WORKBENCH_KIND_META,
  closeWorkbenchTab,
  openWorkbenchTab,
  workbenchTabId,
  type BareWorkbenchKind,
  type DesktopShellState,
  type WorkbenchKind,
  type WorkbenchTab,
  type WorkbenchTabOf,
} from '../shared/desktopShellState';
import { dockGroupActions, dockTab } from './dockControls';
import type { createTerminalPane } from './terminalPane';

/**
 * What one kind of pane does in the dock. `zone` places a new tab when no tab
 * of its kind is open: `edge` at the dock's left edge, `navigator` left of the
 * documents, `document` with them, `bottom` below them.
 */
export interface PaneKind<T extends WorkbenchTab = WorkbenchTab> {
  readonly zone: 'edge' | 'navigator' | 'document' | 'bottom';
  /** The panel's size when its tab is first added. */
  readonly size?: { readonly width?: number; readonly height?: number };
  /** Fill the panel on its first visible layout, once per tab. */
  mount(tab: T, host: HTMLElement): void;
  /** Each layout while the panel is visible. */
  layout?(tab: T, host: HTMLElement): void;
  /** When the panel becomes the dock's active one. */
  activate?(tab: T): void;
  /** Refresh a visible pane after its tab or its content changed. */
  update?(tab: T, host: HTMLElement): void;
  /** The tab closed: release what `mount` acquired. */
  release?(tab: T): void;
  /** Whether the tab holds unsaved changes; the pane owns the answer. */
  isDirty?(tab: T): boolean;
}

/** Each kind's pane, handed only tabs of its kind. */
export type PaneTable = {
  readonly [K in WorkbenchKind]: PaneKind<WorkbenchTabOf<K>>;
};

interface WorkbenchControllerDeps {
  session: string;
  isActive(): boolean;
  /** Asks before discarding a dirty tab; runs `discard` only on consent. */
  confirmDiscard(title: string, discard: () => void): void;
  panes: PaneTable;
  terminalPane: ReturnType<typeof createTerminalPane>;
  getState(): DesktopShellState;
  updateShell(next: DesktopShellState): void;
}

/** A project owns one dock. Reparenting a panel never disposes its resources. */
export function createWorkbenchController(deps: WorkbenchControllerDeps) {
  const { getState, updateShell, isActive, panes, terminalPane } = deps;
  const element = document.createElement('div');
  element.className = 'shell-dock';
  element.dataset.session = deps.session;
  // Shift+F10 opens a tab's menu wherever focus sits in the tab: on
  // dockview's tab itself or on a control inside ours.
  element.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.key !== 'F10' || !event.shiftKey)
      return;
    if (!(event.target instanceof Element)) return;
    const tab = event.target
      .closest('.dv-tab')
      ?.querySelector<HTMLElement>('.shell-dock-tab');
    if (!tab) return;
    event.preventDefault();
    const bounds = tab.getBoundingClientRect();
    tab.dispatchEvent(
      new MouseEvent('contextmenu', {
        clientX: bounds.left,
        clientY: bounds.bottom,
      }),
    );
  });
  let dock: DockviewApi | undefined;
  let reconciling = false;
  let disposed = false;
  let persistFrame: number | undefined;
  let layoutFrame: number | undefined;
  let layoutPending = false;
  let openingGroup: DockviewGroupPanel | undefined;
  let lastRequestedTab: string | undefined;
  const panels = new Map<
    string,
    {
      element: HTMLElement;
      rendered?: WorkbenchTab;
      needsUpdate: boolean;
    }
  >();
  const subscriptions: { dispose(): void }[] = [];
  /** A tab's pane, typed for the tab's kind. */
  const paneOf = <K extends WorkbenchKind>(
    kind: K,
  ): PaneKind<WorkbenchTabOf<K>> => panes[kind];
  const tabFor = (id: string) =>
    getState().workbenchTabs.find((tab) => tab.id === id);
  const isDirty = (id: string) => {
    const tab = tabFor(id);
    return tab !== undefined && (paneOf(tab.kind).isDirty?.(tab) ?? false);
  };
  const zoneOf = (id: string) => {
    const tab = tabFor(id);
    return tab && paneOf(tab.kind).zone;
  };

  function persist() {
    if (reconciling || disposed || !dock || persistFrame !== undefined) return;
    persistFrame = requestAnimationFrame(() => {
      persistFrame = undefined;
      if (!dock || disposed) return;
      const activeTabId = dock.activePanel?.id;
      lastRequestedTab = activeTabId;
      updateShell({ ...getState(), activeTabId, dockLayout: dock.toJSON() });
    });
  }

  function layoutVisibleSurfaces() {
    layoutPending = true;
    scheduleRender();
  }

  function scheduleRender() {
    if (disposed || !isActive() || layoutFrame !== undefined) return;
    layoutFrame = requestAnimationFrame(() => {
      layoutFrame = undefined;
      if (!dock) syncState();
      if (!dock || disposed || !isActive()) return;
      const layout = layoutPending;
      layoutPending = false;
      if (layout) {
        if (
          dock.width !== element.clientWidth ||
          dock.height !== element.clientHeight
        )
          dock.layout(element.clientWidth, element.clientHeight);
        // The overflow menu can take room from the active tab after
        // Dockview selects it, including on restore.
        for (const tab of element.querySelectorAll(
          '.dv-tabs-container .dv-active-tab',
        ))
          tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
      for (const panel of dock.panels) {
        if (!panel.api.isVisible) continue;
        const surface = panels.get(panel.id);
        if (!surface || (!layout && !surface.needsUpdate)) continue;
        const tab = tabFor(panel.id);
        if (!tab) continue;
        const pane = paneOf(tab.kind);
        if (!surface.rendered) pane.mount(tab, surface.element);
        else if (surface.needsUpdate || surface.rendered !== tab)
          pane.update?.(tab, surface.element);
        surface.rendered = tab;
        surface.needsUpdate = false;
        if (layout) pane.layout?.(tab, surface.element);
      }
    });
  }

  // Monaco and xterm can resize their containers. Queue their measurements
  // with the dock's other layout work, outside ResizeObserver delivery.
  const observer = new ResizeObserver(layoutVisibleSurfaces);
  observer.observe(element);

  function release(tab: WorkbenchTab) {
    panels.delete(tab.id);
    paneOf(tab.kind).release?.(tab);
  }

  function disposeWorkbenchTab(id: string) {
    const tab = tabFor(id);
    if (!tab) return;
    if (isDirty(id)) deps.confirmDiscard(tab.title, () => removeTab(id));
    else removeTab(id);
  }

  function removeTab(id: string) {
    const tab = tabFor(id);
    if (!tab || disposed) return;
    reconciling = true;
    try {
      const panel = dock?.getPanel(id);
      if (panel) dock?.removePanel(panel);
      release(tab);
      const next = closeWorkbenchTab(getState(), id);
      lastRequestedTab = dock?.activePanel?.id;
      updateShell({
        ...next,
        activeTabId: lastRequestedTab,
        dockLayout: dock?.toJSON() ?? null,
      });
    } finally {
      reconciling = false;
    }
    layoutVisibleSurfaces();
  }

  function openKind(kind: BareWorkbenchKind, group?: DockviewGroupPanel) {
    openingGroup = group;
    updateShell(openWorkbenchTab(getState(), { kind }));
    if (group) {
      const panel = dock?.getPanel(getState().activeTabId ?? '');
      if (panel && panel.group !== group) panel.api.moveTo({ group });
    }
    openingGroup = undefined;
  }

  function positionFor(tab: WorkbenchTab): AddPanelPositionOptions | undefined {
    if (openingGroup) return { referenceGroup: openingGroup };
    const firstPanel = dock?.panels.at(0);
    if (!dock || !firstPanel) return undefined;
    const sameKind = dock.panels.find(
      (panel) => tabFor(panel.id)?.kind === tab.kind,
    );
    if (sameKind) return { referencePanel: sameKind };
    const document = dock.panels.find(
      (panel) => zoneOf(panel.id) === 'document',
    );
    const fallback = dock.activePanel ?? firstPanel;
    switch (paneOf(tab.kind).zone) {
      case 'edge':
        return { direction: 'left' };
      case 'bottom':
        return { referencePanel: document ?? fallback, direction: 'below' };
      case 'navigator':
        if (document) return { referencePanel: document, direction: 'left' };
        break;
      case 'document':
        if (document) return { referencePanel: document };
        break;
    }
    return {
      referencePanel: dock.getPanel(workbenchTabId('files')) ?? fallback,
      direction: 'right',
    };
  }

  function ensureDock() {
    if (
      dock ||
      !element.isConnected ||
      !element.clientWidth ||
      !element.clientHeight
    )
      return;
    dock = createDockview(element, {
      theme: {
        name: 'texra',
        className: 'dockview-theme-texra',
        gap: 1,
        dndOverlayMounting: 'absolute',
        dndPanelOverlay: 'group',
      },
      disableFloatingGroups: true,
      defaultRenderer: 'always',
      // Keep a single scroll position. The custom scrollbar can restore
      // an older offset after the browser has revealed the selected tab.
      scrollbars: 'native',
      dndStrategy: 'pointer',
      // Outer-edge drops make a column/row beside the entire workspace.
      // Give that target a usable hit area and preview its resulting size.
      dndEdges: {
        activationSize: { type: 'pixels', value: 24 },
        size: { type: 'percentage', value: 100 / 3 },
        smallWidthBoundary: 0,
        smallHeightBoundary: 0,
      },
      // Preview the resulting group, including its tab strip, even when the
      // destination is compact. Tab-strip drops keep the insertion marker.
      dropOverlayModel: ({ location }) =>
        location === 'content'
          ? { smallWidthBoundary: 0, smallHeightBoundary: 0 }
          : undefined,
      createComponent: ({ id }) => {
        const tab = tabFor(id);
        if (!tab) throw new Error(`Unknown saved workspace tab: ${id}`);
        // Dockview restores hidden tabs too. Allocate their containers
        // here and keep the same elements across moves between groups.
        let surface = panels.get(id);
        if (!surface) {
          const element = document.createElement('section');
          element.className = `shell-dock-surface shell-dock-${tab.kind}`;
          element.dataset.kind = tab.kind;
          element.dataset.panelId = id;
          surface = { element, needsUpdate: false };
          panels.set(id, surface);
        }
        return {
          element: surface.element,
          init() {},
          layout: layoutVisibleSurfaces,
          onShow: layoutVisibleSurfaces,
        };
      },
      createTabComponent: ({ id }) => dockTab(id, actions),
      defaultTabComponent: 'texra',
      createRightHeaderActionComponent: (group) =>
        dockGroupActions(group, actions),
      createWatermarkComponent: () => {
        const watermark = document.createElement('div');
        watermark.className = 'shell-dock-empty';
        return {
          element: watermark,
          init({ containerApi, group }) {
            const target = containerApi.groups.find(
              (candidate) => candidate.id === group?.id,
            );
            render(
              html`
                ${renderEmptyState({
                  icon: 'table-columns',
                  title: target ? 'Empty pane' : 'Open a view',
                  body: 'Drag a tab here, or choose a view below.',
                })}
                <div class="shell-dock-empty-actions">
                  ${(['agent', 'files', 'terminal'] as const).map((kind) =>
                    renderLabeledActionButton({
                      text: WORKBENCH_KIND_META[kind].label,
                      icon: WORKBENCH_KIND_META[kind].icon,
                      kind: 'secondary',
                      onClick: () => openKind(kind, target),
                    }),
                  )}
                  ${
                    target
                      ? renderLabeledActionButton({
                          text: 'Close pane',
                          icon: ACTION_ICON.dismiss,
                          kind: 'ghost',
                          onClick: () => {
                            if (target.panels.length === 0)
                              containerApi.removeGroup(target);
                          },
                        })
                      : nothing
                  }
                </div>
              `,
              watermark,
            );
          },
          dispose() {
            render(nothing, watermark);
          },
        };
      },
    });
    reconciling = true;
    const savedLayout = getState().dockLayout;
    if (savedLayout) {
      try {
        dock.fromJSON(savedLayout);
      } catch (error) {
        console.warn('[desktop] Rebuilding unreadable docking layout', error);
        dock.clear();
      }
    }
    reconciling = false;
    subscriptions.push(
      dock.onDidLayoutChange(() => {
        persist();
        layoutVisibleSurfaces();
      }),
    );
    subscriptions.push(
      dock.onDidActivePanelChange(() => {
        const tab = dock?.activePanel && tabFor(dock.activePanel.id);
        if (tab && isActive()) {
          const surface = panels.get(tab.id);
          const activate = paneOf(tab.kind).activate;
          if (surface?.rendered && activate) {
            surface.needsUpdate = false;
            activate(tab);
          }
        }
        persist();
        layoutVisibleSurfaces();
      }),
    );
    subscriptions.push(
      dock.onWillDrop((event) => {
        if (event.kind !== 'edge' || event.position === 'center') return;
        const data = event.getData();
        const id =
          data?.panelId ??
          dock?.groups.find((group) => group.id === data?.groupId)?.activePanel
            ?.id;
        if (!id || !dock) return;
        const horizontal =
          event.position === 'left' || event.position === 'right';
        const size = horizontal
          ? { width: Math.round(dock.width / 3) }
          : { height: Math.round(dock.height / 3) };
        // Dockview completes the move synchronously. Resize the resulting
        // group before paint; its default equal redistribution would disagree
        // with the preview whenever the root already has several children.
        queueMicrotask(() => {
          if (!disposed) dock?.getPanel(id)?.group.api.setSize(size);
        });
      }),
    );
  }

  const actions = {
    api: () => {
      if (!dock) throw new Error('The workbench dock is not created yet.');
      return dock;
    },
    tab: tabFor,
    isDirty,
    open: openKind,
    close: disposeWorkbenchTab,
  };
  function syncState() {
    if (disposed || reconciling) return;
    ensureDock();
    if (!dock) return;
    reconciling = true;
    let changed = false;
    try {
      for (const tab of getState().workbenchTabs) {
        let panel = dock.getPanel(tab.id);
        if (!panel) {
          changed = true;
          panel = dock.addPanel({
            id: tab.id,
            component: 'surface',
            title: tab.title,
            position: positionFor(tab),
            renderer: 'always',
            minimumWidth: 160,
            minimumHeight: 100,
          });
          const pane = paneOf(tab.kind);
          if (pane.size) panel.api.setSize(pane.size);
          // The first document narrows the agent and the file tree to give
          // it room.
          if (
            pane.zone === 'document' &&
            !dock.panels.some(
              (other) => other.id !== tab.id && zoneOf(other.id) === 'document',
            )
          ) {
            dock.getPanel(workbenchTabId('agent'))?.api.setSize({
              width: Math.min(380, element.clientWidth * 0.35),
            });
            dock.getPanel(workbenchTabId('files'))?.api.setSize({
              width: Math.min(220, element.clientWidth * 0.2),
            });
          }
        }
        if (panel.title !== tab.title) panel.api.setTitle(tab.title);
      }
      const requested = getState().activeTabId;
      if (requested !== lastRequestedTab) {
        dock.getPanel(requested ?? '')?.api.setActive();
        changed = true;
      }
      lastRequestedTab = requested;
    } finally {
      reconciling = false;
    }
    layoutVisibleSurfaces();
    if (changed) persist();
  }

  return {
    element,
    syncState,
    openKind,
    showKind(kind: BareWorkbenchKind) {
      const existing = getState().workbenchTabs.findLast(
        (tab) => tab.kind === kind,
      );
      if (!existing) return openKind(kind);
      updateShell({ ...getState(), activeTabId: existing.id });
    },
    disposeWorkbenchTab,
    /** Redraw a tab whose pane's state changed (its unsaved mark). */
    redrawTab(id: string) {
      dock?.getPanel(id)?.api.updateParameters({});
    },
    activeTabId: () => dock?.activePanel?.id,
    /** A burst of changes needs one update per visible pane. A hidden tab
     *  catches up at its next layout, even if it is in a split group. */
    refresh(...kinds: readonly WorkbenchKind[]) {
      for (const surface of panels.values()) {
        const tab = surface.rendered;
        if (!tab || surface.needsUpdate || !kinds.includes(tab.kind)) continue;
        surface.needsUpdate = true;
        if (dock?.getPanel(tab.id)?.api.isVisible) scheduleRender();
      }
    },
    isVisible: (kind: Exclude<BareWorkbenchKind, 'terminal'>) =>
      dock?.getPanel(workbenchTabId(kind))?.api.isVisible ?? false,
    openTerminalCommand(initialCommand: string) {
      const next = openWorkbenchTab(getState(), { kind: 'terminal' });
      if (next.activeTabId)
        terminalPane.holdInput(next.activeTabId, `${initialCommand}\r`);
      updateShell(next);
      if (!isActive() && next.activeTabId)
        terminalPane.activate(next.activeTabId, true);
    },
    dispose() {
      observer.disconnect();
      disposed = true;
      if (persistFrame !== undefined) cancelAnimationFrame(persistFrame);
      if (layoutFrame !== undefined) cancelAnimationFrame(layoutFrame);
      for (const subscription of subscriptions) subscription.dispose();
      dock?.dispose();
      // An offscreen terminal command can own a shell before its panel
      // mounts. Release every tab through the same path as an explicit close.
      for (const tab of getState().workbenchTabs) release(tab);
    },
  };
}
