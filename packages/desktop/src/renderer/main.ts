// Bundled product typeface. Imported before the token sheets so the faces are
// registered by the time --wa-font-family-body resolves. Geist carries the UI,
// JetBrains Mono the code/terminal/path surfaces; both are self-hosted rather
// than fetched, since the app must render identically offline.
import { Schema } from 'effect';
import {
  attentionOf,
  decodingDefault,
  extractErrorMessage,
  formatResultCount,
} from '@texra-ai/worldline/schemas';
import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';

import './styles.css';
import '@ui/styles/documentStyles';

import '@ui/wa';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/dialog/dialog.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/popover/popover.js';
import WaSplitPanel from '@awesome.me/webawesome/dist/components/split-panel/split-panel.js';
import { html, nothing, render, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import './TexraDiffView';
import {
  PersistedState,
  type KeyValueStore,
} from '@ui/progress/PersistedState';

import { DESKTOP_THEME_KIND } from '@texra/shared/ipc';
import { runStatusLabel } from '@ui/copy/runStatus';
import { createSessionSurfaces } from '@ui/progress/sessionSurfaces';
import { ProgressApp } from '@ui/progress/ProgressApp';

import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { TEXRA_TAGLINE } from '@ui/copy/onboarding';
import { applyHostBodyTheme } from './hostTheme';
import { formatDesktopAccelerator } from '../shared/accelerators';
import type { OsPlatform } from '@texra/shared/osPlatform';
import { type Shell } from './shell';

import {
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandEntry,
  dispatchDesktopCommand,
  type DesktopCommandActions,
} from '../shared/desktopCommandSurface';
import { createDesktopCommandPalette } from './desktopCommandPalette';
import {
  createDesktopShortcutRegistry,
  desktopCommandPaletteShortcut,
} from './desktopShortcutRegistry';
import './desktopShell.css';
import {
  shellSidebarTemplate,
  shellStatusBarTemplate,
  type RailProject,
} from './desktopShell';
import {
  initialDesktopShellState,
  openWorkbenchTab,
  workbenchTabId,
  setSidebarWidth,
  toggleSidebar,
  WORKBENCH_KIND_META,
  type DesktopShellState,
} from '../shared/desktopShellState';
import {
  DESKTOP_PROJECT_COMMANDS,
  type DesktopDrainProgress,
} from '../shared/desktopProjectMessages';
import {
  DESKTOP_SHELL_COMMANDS,
  DesktopThemePreferenceSchema,
} from '../shared/desktopShellMessages';
import {
  resolveDesktopPushes,
  resolveSessionWire,
} from '../shared/hostBridgeChannels';
import { createDesktopPromptOverlay } from './promptOverlay';
import { createDiscardChangesDialog } from './discardDialog';
import { createDesktopSettingsDialog } from './settingsDialog';
import { createLogsPane } from './logsPane';
import { createProjectWorkbench } from './projectWorkbench';
import { injectXtermStyles } from './terminalPane';
import { createProjectRail } from './projectRail';
import { createMessageRoutes, postToMain } from './messageRoutes';

const foundAppRoot = document.querySelector<HTMLElement>('#app');

if (foundAppRoot == null) {
  throw new Error('TeXRA desktop renderer root was not found.');
}
// Bound after the check so the functions below see it present.
const appRoot: HTMLElement = foundAppRoot;

// =============================================================================
// Desktop shell
// =============================================================================
//
// Project navigation stays in the sidebar; the agent and workspace can share
// the remaining canvas or expand to use it independently.

// Renderer state survives a reload in `localStorage` (the preload `getState`
// is in-memory). Reads run at module load: unreadable storage or non-JSON
// falls back to the default, a refused write goes unsaved, both loudly.
const rendererState: KeyValueStore = {
  get(key) {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw === null) return undefined;
      return JSON.parse(raw);
    } catch (error) {
      console.warn(
        `[desktop] Saved renderer state "${key}" is unreadable; falling back to defaults.`,
        error,
      );
      return undefined;
    }
  },
  update(key, value) {
    try {
      if (value === undefined) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      console.warn(
        `[desktop] Could not save renderer state "${key}"; it will not survive a reload.`,
        error,
      );
    }
  },
};
const appearance = new PersistedState(
  rendererState,
  'desktop.appearance',
  Schema.Struct({
    theme: decodingDefault(DesktopThemePreferenceSchema, 'system'),
  }),
);
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
const forcedColors = window.matchMedia('(forced-colors: active)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
function currentTheme() {
  if (forcedColors.matches) return DESKTOP_THEME_KIND.HIGH_CONTRAST;
  const preference = appearance.getState().theme;
  const dark =
    preference === 'dark' || (preference === 'system' && darkScheme.matches);
  return dark ? DESKTOP_THEME_KIND.DARK : DESKTOP_THEME_KIND.LIGHT;
}
function applyTheme(): void {
  const theme = currentTheme();
  const forced = forcedColors.matches;
  const dark = forced ? darkScheme.matches : theme !== DESKTOP_THEME_KIND.LIGHT;
  // light-dark() tokens and native form controls must follow the chosen
  // appearance even when it differs from the operating system. Under forced
  // colors, follow the OS polarity and hand nativeTheme back to `system` so
  // light high-contrast themes never inherit dark window chrome.
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  applyHostBodyTheme(theme);
  for (const project of projectWorkbenches.values()) project.setTheme(theme);
  postToMain({
    command: DESKTOP_SHELL_COMMANDS.SET_THEME,
    preference: forced ? 'system' : appearance.getState().theme,
    dark,
  });
}
/** Cross-fade the whole window (including canvas widgets and shadow roots) on
 *  an explicit theme switch, falling back to an instant swap under reduced
 *  motion or when the theme did not change. */
function transitionTheme(previous: ReturnType<typeof currentTheme>): void {
  const next = currentTheme();
  if (
    previous === next ||
    reducedMotion.matches ||
    typeof document.startViewTransition !== 'function'
  ) {
    applyTheme();
    return;
  }
  document.startViewTransition(applyTheme);
}
darkScheme.addEventListener('change', applyTheme);
forcedColors.addEventListener('change', applyTheme);

// The one Shell of this window: which projects are open and which one
// the window shows come from the main process; the collapsed set is the
// rail's own and persists. Until the first projects report the launcher is
// assumed usable so the empty state does not flash before the projects arrive.
const persistedShell = new PersistedState(
  rendererState,
  'shell',
  Schema.Struct({
    collapsed: decodingDefault(Schema.Array(Schema.String), []),
  }),
);
let shell: Shell = {
  active: '',
  open: [],
  collapsed: persistedShell.getState().collapsed,
};
/** The main process's recent list, as its last projects message sent it;
 *  undefined until the first one. */
let recentProjects: readonly string[] | undefined;
let draining: DesktopDrainProgress = null;
/** Set while a projects message is applied, which is synchronous: a layout
 *  or render signal that a disposal or adoption raises meanwhile would paint
 *  an intermediate owner. A callback the browser schedules (a frame, a
 *  resize) never runs inside it. */
let applyingProjectList = false;
// The no-workspace session is never among the open projects; how a project
// is named is its host snapshot's.
const hasWorkspace = () =>
  recentProjects === undefined || shell.open.includes(shell.active);
function setShell(next: Shell): void {
  shell = next;
  persistedShell.setState({ collapsed: [...next.collapsed] });
  rerenderShell();
}
// One session view, one surface, and one host snapshot per open project, on the one
// webview runtime; the rail, the conversation shell, the palette, and the
// chrome read those three records and nothing else.
const sessionWire = resolveSessionWire();
const projectSessions = createSessionSurfaces({
  storage: rendererState,
  post: sessionWire.post,
});
sessionWire.onMessage(projectSessions.receive);
let shellRenderQueued = false;
function scheduleShellRender(): void {
  if (shellRenderQueued) return;
  shellRenderQueued = true;
  queueMicrotask(() => {
    if (shellRenderQueued) rerenderShell();
  });
}
projectSessions.onChange(scheduleShellRender);
// A project whose session has not framed its host snapshot yet is not listed:
// the rail shows what is known.
const railProjects = (): RailProject[] =>
  shell.open.flatMap((key) => {
    const session = projectSessions.get(key);
    const canonicalDisplay = session?.host$.get()?.project;
    if (!session || !canonicalDisplay) return [];
    const projectName = projectWorkbenches.get(key)?.getState().projectName;
    const display = projectName
      ? { ...canonicalDisplay, name: projectName }
      : canonicalDisplay;
    const view = session.view$.get();
    return [{ display, view, surface: session.surface$.get() }];
  });
const activeRailProject = (projects: readonly RailProject[]) =>
  projects.find((project) => project.display.key === shell.active);
let renamingProjectKey: string | undefined;

function renameProject(key: string, name: string): void {
  const project = projectWorkbenches.get(key);
  project?.updateState({ ...project.getState(), projectName: name });
}
// The renderer has no Node types by design, so the platform is read from the
// navigator, and an inconclusive one takes the non-mac branch.
const rendererPlatform = ((): OsPlatform => {
  const platform = window.navigator.platform.toLowerCase();
  if (platform.includes('mac')) return 'darwin';
  if (platform.includes('win')) return 'win32';
  return 'linux';
})();
document.body.dataset.desktopPlatform = rendererPlatform;
// The palette button's tooltip quotes the command catalog's name verbatim
// (the same source the palette reads), with its shortcut.
const paletteShortcut = desktopCommandPaletteShortcut(rendererPlatform);
const paletteAccelerator = formatDesktopAccelerator(
  paletteShortcut.accelerator,
  rendererPlatform,
);
const commandsTitle = paletteAccelerator
  ? `${paletteShortcut.label} - ${paletteAccelerator}`
  : paletteShortcut.label;

// =============================================================================
// Conversation-first shell state
// =============================================================================
//
// The task canvas is permanent. Workbench tabs can live in independently
// resizable Right and Bottom panes without replacing the conversation.

const projectWorkbenches = new Map<
  string,
  ReturnType<typeof createProjectWorkbench>
>();
// The rail's actions and records, over every open project.
const projectRail = createProjectRail({
  shell: () => shell,
  projects: () => railProjects(),
  sessions: projectSessions,
  workbenches: projectWorkbenches,
});
projectSessions.followSeen(() => shell.active);
const selectProject = projectRail.selectProject;

function currentWorkbench() {
  const project = projectWorkbenches.get(shell.active);
  if (!project) throw new Error(`No workbench for project ${shell.active}.`);
  return project;
}

function shellState(): DesktopShellState {
  return (
    projectWorkbenches.get(shell.active)?.getState() ??
    initialDesktopShellState()
  );
}

function updateShell(next: DesktopShellState): void {
  currentWorkbench().updateState(next);
}

function layoutChanged(session: string): void {
  if (applyingProjectList) return;
  projectWorkbenches.get(session)?.workbench.syncState();
  if (session === shell.active) rerenderShell();
}

function showTerminalView(): void {
  currentWorkbench().workbench.showKind('terminal');
}

function showFilesView(): void {
  currentWorkbench().workbench.showKind('files');
}

// Each project retains its conversation element and document resources across
// tab moves, group splits and selection changes.
const noWorkspacePlaceholder: HTMLElement = document.createElement('section');
{
  // No project open: nothing can run yet, so say what TeXRA is and open one.
  noWorkspacePlaceholder.className = 'desktop-empty-workspace';
  render(
    html`
      <section class="desktop-empty-workspace-panel">
        <div class="shell-empty-icon icon-surface is-size-l">
          ${waIcon('folder-open')}
        </div>
        <h1>Open a project to start</h1>
        <p>${TEXRA_TAGLINE}</p>
        <ul class="desktop-empty-workspace-capabilities">
          <li>
            Derive results, check proofs, search literature, and edit LaTeX or
            code.
          </li>
          <li>
            It works on its own: runs commands, edits files, and shows what it
            changed.
          </li>
          <li>Bring your own model keys or subscriptions.</li>
        </ul>
        <div class="desktop-empty-workspace-actions">
          ${renderLabeledActionButton({
            icon: 'folder-open',
            text: desktopCommandEntry(
              DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
            ).title,
            kind: 'primary',
            onClick: () =>
              postToMain({
                command: DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
              }),
          })}
        </div>
      </section>
    `,
    noWorkspacePlaceholder,
  );
}

const settingsDialog = createDesktopSettingsDialog(appRoot, {
  getTheme: () => appearance.getState().theme,
  setTheme: (theme) => {
    const previous = currentTheme();
    appearance.setState({ theme });
    transitionTheme(previous);
  },
});

// The logs viewer is hosted directly in its workbench tab body.
const logsController = createLogsPane();
const logsPane = logsController.element;

const promptOverlay = createDesktopPromptOverlay(
  appRoot,
  projectSessions.runtime,
);
const confirmDiscard = createDiscardChangesDialog(appRoot);
applyTheme();

function shellWorkspaceToolbarTemplate(): TemplateResult {
  const projects = railProjects();
  const activeProject = activeRailProject(projects);
  // The sidebar is the only home for the rail's per-run pending-approval
  // badge (RunTabs.ts). Collapsing it removes that cue entirely, so a
  // call held at the approval gate — often on a workflow's child run, not
  // the one on screen, or in a project not shown — can stall with zero
  // visible affordance (#11511). Surface the same signal on the toggle that
  // reopens the rail.
  const hasPendingApproval = projects.some(
    (project) => attentionOf(project.view).requests.length > 0,
  );
  const sidebarCollapsedWithPendingApproval =
    shellState().sidebarCollapsed && hasPendingApproval;
  let sidebarToggleLabel = shellState().sidebarCollapsed
    ? 'Show sidebar'
    : 'Hide sidebar';
  if (sidebarCollapsedWithPendingApproval) {
    sidebarToggleLabel = `Show sidebar (${runStatusLabel('waitingOnUser').toLowerCase()})`;
  }
  const sidebarToggle = html`<span class="shell-status-button">
    ${renderIconActionButton({
      id: 'shellSidebarToggle',
      icon: 'table-columns',
      label: sidebarToggleLabel,
      tooltip: sidebarToggleLabel,
      className: 'shell-header-button',
      size: 's',
      onClick: () => updateShell(toggleSidebar(shellState())),
    })}
    ${
      sidebarCollapsedWithPendingApproval
        ? html`<span
            class="status-indicator shell-hidden-approval-badge tone-warning"
            aria-hidden="true"
          ></span>`
        : nothing
    }
  </span>`;
  return html`
    <header class="shell-workspace-toolbar">
      ${sidebarToggle}
      <span class="shell-workspace-project truncate"
        >${activeProject?.display.name ?? 'TeXRA'}</span
      >
      <nav class="shell-view-switch" aria-label="Project views">
        ${renderLabeledActionButton({
          id: 'shellToggleAgent',
          text: WORKBENCH_KIND_META.agent.label,
          icon: WORKBENCH_KIND_META.agent.icon,
          kind: 'ghost',
          className: 'is-compact',
          disabled: !hasWorkspace(),
          onClick: () => currentWorkbench().workbench.openKind('agent'),
        })}
      </nav>
      <div class="shell-workspace-tools">
        ${renderLabeledActionButton({
          id: 'shellToggleSidePanel',
          icon: WORKBENCH_KIND_META.files.icon,
          text: WORKBENCH_KIND_META.files.label,
          kind: 'ghost',
          className: 'is-compact',
          disabled: !hasWorkspace(),
          onClick: () => currentWorkbench().workbench.showKind('files'),
        })}
        ${renderLabeledActionButton({
          id: 'shellToggleTerminalPanel',
          icon: WORKBENCH_KIND_META.terminal.icon,
          text: WORKBENCH_KIND_META.terminal.label,
          kind: 'ghost',
          className: 'is-compact',
          disabled: !hasWorkspace(),
          onClick: showTerminalView,
        })}
      </div>
    </header>
  `;
}

/**
 * Store the split handle's measured size on this project's surface.
 */
function recordLayoutMeasurement(next: DesktopShellState): void {
  if (applyingProjectList) return;
  projectWorkbenches.get(shell.active)?.updateState(next);
}

/**
 * Read the split handle's measured size from a `wa-reposition` event.
 *
 * A panel that has not been laid out yet has `size === 0`, so the component's
 * pixels↔percent conversion produces NaN/Infinity and the first reposition
 * event can carry a non-finite `positionInPixels`. Skip that emission; the
 * panel's resize observer re-fires with the real measurement after layout.
 */
function measuredSplitPosition(event: Event): number | undefined {
  if (!(event.currentTarget instanceof WaSplitPanel)) return undefined;
  const value = event.currentTarget.positionInPixels;
  return Number.isFinite(value) ? value : undefined;
}

function rememberSidebarWidth(event: Event): void {
  if (shellState().sidebarCollapsed) return;
  const width = measuredSplitPosition(event);
  if (width == null) return;
  recordLayoutMeasurement(setSidebarWidth(shellState(), width));
}

const CLOSED_SPLIT_STYLE = '--divider-width: 0px; --min: 0px';

function projectWorkbenchesTemplate(): TemplateResult {
  return html`${repeat(
    projectWorkbenches.values(),
    (project) => project.session,
    (project) =>
      html`<div
        class="shell-project-workbench"
        data-session=${project.session}
        ?hidden=${project.session !== shell.active}
      >
        ${project.workbench.element}
      </div>`,
  )} `;
}

function shellTemplate(): TemplateResult {
  const main = projectWorkbenchesTemplate();

  return html`
    <div class="desktop-app">
      ${shellWorkspaceToolbarTemplate()}
      <wa-split-panel
        class="shell-frame ${shellState().sidebarCollapsed ? 'shell-frame-collapsed' : ''}"
        orientation="horizontal"
        primary="start"
        position-in-pixels=${shellState().sidebarCollapsed ? 0 : shellState().sidebarWidth}
        ?disabled=${shellState().sidebarCollapsed}
        style=${shellState().sidebarCollapsed ? CLOSED_SPLIT_STYLE : nothing}
        @wa-reposition=${rememberSidebarWidth}
      >
        <div
          slot="start"
          class="shell-sidebar-slot"
          ?hidden=${shellState().sidebarCollapsed}
        >
          ${shellSidebarTemplate(
            {
              projects: railProjects(),
              recent: recentProjects ?? [],
              renamingProjectKey,
              shell,
              commandsTitle,
            },
            {
              onNewTask: returnToLauncher,
              onOpenCommands: () => palette.open(),
              onOpenFolder: () =>
                postToMain({
                  command: DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
                }),
              onOpenRecent: (root) =>
                postToMain({
                  command: DESKTOP_PROJECT_COMMANDS.OPEN_RECENT,
                  root,
                }),
              onSelectProject: selectProject,
              onToggleProject: (key) =>
                setShell({
                  ...shell,
                  collapsed: shell.collapsed.includes(key)
                    ? shell.collapsed.filter((other) => other !== key)
                    : [...shell.collapsed, key],
                }),
              onProjectAction: (key, action) => {
                if (action !== 'rename')
                  return projectRail.runProjectAction(key, action);
                renamingProjectKey = key;
                rerenderShell();
              },
              onRenameProject: renameProject,
              onCloseRename: () => {
                renamingProjectKey = undefined;
                rerenderShell();
              },
              onOpenSettings: () => settingsDialog.open(),
            },
          )}
        </div>
        <div slot="end" class="shell-frame-main-panel">
          <div class="shell-workspace-layout">${main}</div>
        </div>
      </wa-split-panel>
      ${
        hasWorkspace()
          ? shellStatusBarTemplate({
              active: shell.active,
              planUsage:
                projectSessions.get(shell.active)?.host$.get()?.planUsage ?? [],
            })
          : nothing
      }
    </div>
  `;
}

let surfaceLayoutFrame: number | undefined;
const surfaceResizeObserver = new ResizeObserver(() => {
  if (surfaceLayoutFrame !== undefined) return;
  // Monaco/xterm mutate layout. Run outside ResizeObserver delivery so those
  // writes cannot feed back into the observer loop in the same frame.
  surfaceLayoutFrame = requestAnimationFrame(() => {
    surfaceLayoutFrame = undefined;
    const project = projectWorkbenches.get(shell.active);
    if (!project) return;
    project.workbench.layoutVisibleSurfaces();
  });
});
const observedSurfaces = new Set<Element>();

function observeSurfaceResizes(): void {
  const surfaces = new Set(
    document.querySelectorAll(
      '.shell-project-workbench:not([hidden]) .shell-dock',
    ),
  );
  for (const element of observedSurfaces) {
    if (surfaces.has(element)) continue;
    surfaceResizeObserver.unobserve(element);
    observedSurfaces.delete(element);
  }
  for (const element of surfaces) {
    if (observedSurfaces.has(element)) continue;
    surfaceResizeObserver.observe(element);
    observedSurfaces.add(element);
  }
}

function rerenderShell(): void {
  shellRenderQueued = false;
  if (applyingProjectList) return;
  projectRail.revealSidebarForOffScreenRequest();
  for (const project of projectWorkbenches.values()) {
    const state = projectSessions.get(project.session);
    project.conversationView.view = state?.view$.get() ?? null;
    project.conversationView.surface = state?.surface$.get() ?? null;
    project.conversationView.host = state?.host$.get() ?? null;
  }
  render(
    projectWorkbenches.has(shell.active)
      ? shellTemplate()
      : recentProjects === undefined
        ? html`
            <main class="desktop-empty-workspace">
              <section class="desktop-empty-workspace-panel">
                <h1>Starting TeXRA</h1>
                <p role="status">
                  ${
                    draining === null
                      ? 'Opening your projects…'
                      : draining.remainingTasks === null
                        ? 'Waiting for the previous TeXRA service to finish its tasks.'
                        : draining.remainingTasks === 0
                          ? 'Finishing the service update…'
                          : `Waiting for the previous TeXRA service to finish its tasks. ${formatResultCount(draining.remainingTasks, 'task')} remaining.`
                  }
                </p>
              </section>
            </main>
          `
        : noWorkspacePlaceholder,
    appRoot,
  );
  const project = projectWorkbenches.get(shell.active);
  project?.workbench.syncState();
  logsController.setActive(project?.workbench.isVisible('logs') ?? false);
  if (project) observeSurfaceResizes();
}

function reportRuntimeFailure(error: unknown): void {
  console.error('TeXRA desktop renderer failure', error);
  const shouldReload = window.confirm(
    `TeXRA encountered an unexpected error.\n\n${extractErrorMessage(error) ?? 'TeXRA could not finish starting up.'}\n\nReload TeXRA now?`,
  );
  if (shouldReload) window.location.reload();
}

// =============================================================================
// Bootstrap
// =============================================================================

// A failed first render or a rejected promise is reported once, loudly, with
// the choice to reload; nothing renders a second copy of the shell.
window.addEventListener('unhandledrejection', (event) => {
  event.preventDefault();
  reportRuntimeFailure(event.reason);
});

try {
  injectXtermStyles();
  logsController.rerenderViewer();
  rerenderShell();
} catch (error) {
  reportRuntimeFailure(error);
}

// =============================================================================
// Onboarding + command palette
// =============================================================================

const desktopRendererCommandActions: DesktopCommandActions = {
  showLauncher: returnToLauncher,
  showLogs: () => currentWorkbench().workbench.openKind('logs'),
  showSettings: settingsDialog.open,
  openDesktopDocs: () => {
    postToMain({ command: DESKTOP_LOCAL_COMMANDS.OPEN_DESKTOP_DOCS });
  },
  openLogFolder: () => {
    postToMain({ command: DESKTOP_LOCAL_COMMANDS.OPEN_LOG_FOLDER });
  },
  openWorkspaceFolder: () => {
    postToMain({ command: DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER });
  },
  saveFile: () => {
    currentWorkbench().saveActiveEditor();
  },
  showTerminal: showTerminalView,
  showFiles: showFilesView,
  switchProject: () =>
    palette.showProjects(
      railProjects().flatMap(({ display }) =>
        display.key === shell.active ? [] : [display],
      ),
      selectProject,
    ),
};
const shortcuts = createDesktopShortcutRegistry({
  document,
  actions: desktopRendererCommandActions,
  openCommands: () => palette.open(),
  platform: rendererPlatform,
});
const palette = createDesktopCommandPalette({
  document,
  actions: desktopRendererCommandActions,
  platform: rendererPlatform,
});
document.body.append(palette.element);

// Clear the active run so the conversation shell shows its empty state.
function returnToLauncher(): void {
  currentWorkbench().workbench.openKind('agent');
  projectSessions.act(shell.active, { kind: 'selectNew' });
}

const routeMessage = createMessageRoutes({
  // A native menu click. Every command acts on the shown project's
  // workbench, so none runs before the project list arrives.
  'desktop:runCommand': (message) => {
    if (projectWorkbenches.has(shell.active)) {
      dispatchDesktopCommand(message.id, desktopRendererCommandActions);
    }
  },
  // `refresh()` re-lists from the root and drops the expansion state, which is
  // the same reset the Files rail already performs each time it is opened —
  // so this stays consistent with how the pane behaves everywhere else rather
  // than introducing a second, subtler kind of refresh.
  'desktop:workspace:filesChanged': (message) => {
    void projectWorkbenches.get(message.session)?.refreshFiles();
  },
  'desktop:openSettings': (message) => settingsDialog.open(message.tab),
  'desktop:setLog': (message) => logsController.applySnapshot(message),
  'desktop:showDiff': (message) => {
    const project = projectWorkbenches.get(message.session);
    project?.reviewPane.open(message);
    project?.workbench.openKind('review');
  },
  'desktop:closeDiff': (message) => {
    // A close takes its own diff off the pane and nothing else; the Review
    // tab goes only once that leaves the pane empty, so a request answered
    // never dismisses another request's preview or an unrelated review.
    const project = projectWorkbenches.get(message.session);
    if (project?.reviewPane.close(message.previewId)) {
      project.workbench.disposeWorkbenchTab(workbenchTabId('review'));
    }
  },
  'desktop:showPdf': (message) => {
    const project = projectWorkbenches.get(message.session);
    if (!project) return;
    project.updateState(
      openWorkbenchTab(project.getState(), {
        kind: 'pdf',
        target: message.pdfUrl,
        title: message.title,
        build: message.build,
      }),
    );
  },
  'desktop:pdfLoadFailed': (message) => {
    for (const project of projectWorkbenches.values())
      project.pdfPane.reportLoadFailure(message.pdfUrl, message.reason);
  },
  'desktop:showPrompt': ({ message }) => promptOverlay.receive(message),
  'desktop:terminal:data': (message) =>
    projectWorkbenches
      .get(message.session)
      ?.terminalPane.write(message.sessionId, message.data),
  'desktop:terminal:exit': (message) =>
    projectWorkbenches
      .get(message.session)
      ?.terminalPane.reportExit(message.sessionId, message.exitCode),
  'desktop:terminal:error': (message) =>
    projectWorkbenches
      .get(message.session)
      ?.terminalPane.reportError(message.sessionId, message.message),
  'desktop:terminal:openCommand': (message) =>
    projectWorkbenches
      .get(message.session)
      ?.workbench.openTerminalCommand(message.initialCommand),
  [DESKTOP_PROJECT_COMMANDS.STARTUP]: (message) => {
    draining = message.draining;
    if (recentProjects === undefined) rerenderShell();
  },
  'desktop:projects': (message) => {
    const previousKey = shell.active;
    // The list changes resource ownership and selection together. Keep signal
    // notifications from painting an intermediate owner during this adoption.
    applyingProjectList = true;
    try {
      recentProjects = message.recent;
      const { open } = message;
      const sessions = [...new Set([...open, message.activeKey])];
      for (const [key, project] of projectWorkbenches) {
        if (sessions.includes(key)) continue;
        project.dispose();
        projectWorkbenches.delete(key);
      }
      projectSessions.sync(sessions);
      for (const key of sessions) {
        if (projectWorkbenches.has(key)) continue;
        const conversationView = new ProgressApp();
        // The attribute sets the property, and the embedded styles select
        // it, as the extension's page markup does. The desktop's rail and
        // title bar are the chrome an embedded shell leaves to its host.
        conversationView.setAttribute('placement', 'embedded');
        conversationView.setAttribute('data-desktop-view', 'progress');
        const project = createProjectWorkbench({
          session: key,
          surfaces: projectSessions,
          logsPane,
          conversationView,
          isActive: () => shell.active === key,
          confirmDiscard,
          onLayoutChanged: layoutChanged,
        });
        projectWorkbenches.set(key, project);
        project.setTheme(currentTheme());
      }
      setShell({
        ...shell,
        active: message.activeKey,
        open,
        collapsed: shell.collapsed.filter((key) => open.includes(key)),
      });
    } finally {
      applyingProjectList = false;
    }
    rerenderShell();
    // The page shows the open projects: what a test's launch waits for. The
    // page itself loads before the main process has opened them.
    document.body.dataset.desktopReady = 'true';
    if (previousKey !== message.activeKey) {
      settingsDialog.remount();
      currentWorkbench().workbench.layoutVisibleSurfaces();
    }
  },
});

// The shell's one message listener, for the desktop commands. The session
// protocol has its own channel (`sessionWire`, above). The settings view's
// pushes reach `<settings-app>` through its own listener and match no route
// here. The preload holds every push until this listener exists.
const routeHostMessage = (event: MessageEvent): void =>
  routeMessage(event.data);
window.addEventListener('message', routeHostMessage);
resolveDesktopPushes().listening();

window.addEventListener('resize', () => {
  const project = projectWorkbenches.get(shell.active);
  if (!project) return;
  project.workbench.layoutVisibleSurfaces();
  project.terminalPane.layout();
});

// =============================================================================
// Shell events: the identity translation of host-bridge messages
// =============================================================================
//
// Every component dispatches the action it wants as a bubbling, composed event
// (`uiEvents.ts`); the surfaces send it to the project it came from. The project
// is the nearest `data-session` on the event's path: the conversation column
// (the shell and its dock) carries the shown project's key, and each project's
// workbench and rail tree its own.

function sessionOf(event: Event): string | undefined {
  for (const node of event.composedPath()) {
    if (node instanceof HTMLElement && node.dataset.session) {
      return node.dataset.session;
    }
  }
  return undefined;
}

projectSessions.listen(appRoot, sessionOf);
// Picking a run also opens the project's agent panel; the rail is bound to
// one active run across every section, so picking a run in another
// project's tree picks that project too.
appRoot.addEventListener('surface-action', (event) => {
  const key = sessionOf(event);
  if (!key) return;
  if (event.detail.kind === 'select' || event.detail.kind === 'selectNew') {
    projectWorkbenches.get(key)?.workbench.openKind('agent');
  }
  if (event.detail.kind === 'select' && key !== shell.active) {
    selectProject(key);
  }
});

// A web link in a message opens in the user's browser. Left to the window
// it would be a navigation, which the window refuses for every host but its
// own allowed few, so the click would do nothing.
appRoot.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  const path = event.composedPath();
  const link = path.find(
    (node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement,
  );
  if (
    !link ||
    !path.some(
      (node) =>
        node instanceof HTMLElement &&
        node.classList.contains('markdown-content'),
    )
  )
    return;
  const url = URL.parse(link.href);
  if (url?.protocol !== 'http:' && url?.protocol !== 'https:') return;
  event.preventDefault();
  postToMain({ command: DESKTOP_SHELL_COMMANDS.OPEN_LINK, url: url.href });
});

// The projects list arrives in reply; each project's session subscribes as it
// opens, and the file tree refreshes when the list names the project this
// window shows.
postToMain({ command: DESKTOP_PROJECT_COMMANDS.REQUEST_PROJECTS });

// Sole owner of "the workspace has unsaved editor changes": the main process
// keeps no copy and learns of it only when this veto raises will-prevent-unload.
window.addEventListener('beforeunload', (event) => {
  const dirty = [...projectWorkbenches.values()].some((project) =>
    project.hasUnsavedChanges(),
  );
  if (!dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

window.addEventListener(
  'unload',
  () => {
    // Nothing is routed to what is disposed below: a project list that
    // arrives late (a window closed while it starts) would open a session
    // on the disposed runtime.
    window.removeEventListener('message', routeHostMessage);
    surfaceResizeObserver.disconnect();
    if (surfaceLayoutFrame !== undefined)
      cancelAnimationFrame(surfaceLayoutFrame);
    shortcuts.dispose();
    for (const project of projectWorkbenches.values()) project.dispose();
    projectWorkbenches.clear();
    projectSessions.dispose();
  },
  { once: true },
);
