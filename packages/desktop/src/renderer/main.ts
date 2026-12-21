// Bundled product typeface. Imported before the token sheets so the faces are
// registered by the time --wa-font-family-body resolves. Geist carries the UI,
// JetBrains Mono the code/terminal/path surfaces; both are self-hosted rather
// than fetched, since the app must render identically offline.
import { Equal, Schema } from 'effect';
import {
  decodingDefault,
  formatResultCount,
  needsUser,
  topRuns,
  runViewOf,
  type RunId,
  type SelectedRunSchema,
  toErrorMessage,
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
import { unsafeSVG } from 'lit/directives/unsafe-svg.js';
import { readState, type KeyValueStore } from '@ui/progress/PersistedState';

import { formatShortDateTime } from '@ui/formatting/dateTimeFormat';
import { DESKTOP_THEME_KIND } from '@texra/shared/ipc';
import { getComposedPathElement } from '@ui/progress/components/composedPath';
import {
  createSessionSurfaces,
  type ConversationOrigin,
} from '@ui/progress/sessionSurfaces';

import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { waSpinner } from '@ui/wa/spinner';
import { TEXRA_TAGLINE } from '@ui/copy/onboarding';
import { TEXRA_MARK_SVG } from '@ui/copy/texraMark';
import { applyHostBodyTheme } from './hostTheme';
import { formatDesktopAccelerator } from '../shared/accelerators';
import type { OsPlatform } from '@texra/shared/osPlatform';
import { type Shell } from './shell';

import {
  BOT_ICON,
  BOT_NAME,
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandEntry,
  desktopCommandIcon,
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
  revealButton,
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
let themePreference = readState(
  rendererState,
  'desktop.appearance',
  Schema.Struct({
    theme: decodingDefault(DesktopThemePreferenceSchema, 'system'),
  }),
).theme;
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');
const forcedColors = window.matchMedia('(forced-colors: active)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
function currentTheme() {
  if (forcedColors.matches) return DESKTOP_THEME_KIND.HIGH_CONTRAST;
  const dark =
    themePreference === 'dark' ||
    (themePreference === 'system' && darkScheme.matches);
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
    preference: forced ? 'system' : themePreference,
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
let shell: Shell = {
  active: '',
  open: [],
  ...readState(
    rendererState,
    'shell',
    Schema.Struct({
      collapsed: decodingDefault(Schema.Array(Schema.String), []),
    }),
  ),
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
  if (!Equal.equals(shell.collapsed, next.collapsed))
    rendererState.update('shell', { collapsed: next.collapsed });
  shell = next;
  rerenderShell();
}
// One session view, one surface, and one host snapshot per open project, on the one
// webview runtime; the rail, the conversation shell, the palette, and the
// chrome read those three records and nothing else.
const sessionWire = resolveSessionWire();
const projectSessions = createSessionSurfaces({
  storage: rendererState,
  post: sessionWire.post,
  onDesktopSelect: showConversation,
});
function showConversation(key: string): void {
  projectWorkbenches.get(key)?.workbench.openKind('agent');
  selectProject(key);
}
sessionWire.onMessage(projectSessions.receive);
// The session may not have loaded when the window gets its Slack bindings.
// Check the selected task's history and creation commit when joining them.
let slackThreads: readonly {
  run: typeof SelectedRunSchema.Type;
  origin: ConversationOrigin;
}[] = [];
// A project whose session has not framed its host snapshot yet is not listed:
// the rail shows what is known.
const railProjects = (): RailProject[] =>
  shell.open.flatMap((key) => {
    const session = projectSessions.get(key);
    const canonicalDisplay = session?.host$.get()?.project;
    if (!session || !canonicalDisplay) return [];
    const surface = session.surface$.get();
    const { projectName } = surface;
    const display = projectName
      ? { ...canonicalDisplay, name: projectName }
      : canonicalDisplay;
    const { listing: view, historyId } = session.view$.get();
    const origins = display.bot
      ? new Map<RunId, ConversationOrigin>()
      : undefined;
    if (origins)
      for (const { run, origin } of slackThreads)
        if (
          historyId === run.historyId &&
          runViewOf(view, run.runId)?.createdAt === run.createdAt
        )
          origins.set(run.runId, origin);
    return [{ display, view, surface, origins }];
  });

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
// Each project owns its layout. The Agent pane can be closed, covered by
// another tab or visible beside it.

const projectWorkbenches = new Map<
  string,
  ReturnType<typeof createProjectWorkbench>
>();
// The rail's actions and records, over every open project.
const projectRail = createProjectRail({
  shell: () => shell,
  sessions: projectSessions,
  workbenches: projectWorkbenches,
});
function visibleConversation(): string | undefined {
  const project = projectWorkbenches.get(shell.active);
  return project?.workbench.isVisible('agent') ? project.session : undefined;
}
// The session whose approval cards the shell last showed. Dockview can
// change this without an update to any conversation.
let displayed: string | undefined;
let nextPaint: number | undefined;
projectSessions.follow(visibleConversation, (session, listingChanged) => {
  if (applyingProjectList) return;
  const app =
    session.key === shell.active
      ? projectWorkbenches.get(session.key)?.conversationView
      : undefined;
  // Drafts and selections need to reach the composer before the next
  // input event, even when the rail will also update at the next paint.
  if (
    app?.surface &&
    (!listingChanged || app.surface !== session.surface$.get())
  )
    app.showSession(session);
  if (listingChanged) schedulePaint();
});

function schedulePaint(): void {
  nextPaint ??= requestAnimationFrame(rerenderShell);
}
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

function layoutChanged(session: string, previous: DesktopShellState): void {
  if (applyingProjectList || session !== shell.active) return;
  const project = currentWorkbench();
  logsController.setActive(project.workbench.isVisible('logs'));
  const next = project.getState();
  if (
    previous.sidebarCollapsed !== next.sidebarCollapsed ||
    previous.sidebarWidth !== next.sidebarWidth ||
    visibleConversation() !== displayed
  )
    schedulePaint();
}

function showTerminalView(): void {
  currentWorkbench().workbench.showKind('terminal');
}

function showFilesView(): void {
  currentWorkbench().workbench.showKind('files');
}

function openBot(): void {
  postToMain({ command: DESKTOP_PROJECT_COMMANDS.OPEN_BOT });
}

const noWorkspacePlaceholder: HTMLElement = document.createElement('section');
{
  // Bot creates its working folder on demand.
  noWorkspacePlaceholder.className = 'desktop-empty-workspace';
  render(
    html`
      <section class="desktop-empty-workspace-panel">
        <div class="shell-empty-icon icon-surface is-size-l">
          ${waIcon(desktopCommandIcon(DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER))}
        </div>
        <h1 class="page-title">What would you like to do?</h1>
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
        <p>
          Chat with ${BOT_NAME} here, or open a project to work with its files.
        </p>
        <div class="desktop-empty-workspace-actions">
          ${renderLabeledActionButton({
            icon: BOT_ICON,
            text: `Open ${BOT_NAME}`,
            kind: 'primary',
            onClick: openBot,
          })}
          ${renderLabeledActionButton({
            icon: desktopCommandIcon(
              DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
            ),
            text: desktopCommandEntry(
              DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
            ).title,
            kind: 'secondary',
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
  session: () => projectSessions.get(shell.active),
  getTheme: () => themePreference,
  setTheme: (theme) => {
    const previous = currentTheme();
    themePreference = theme;
    rendererState.update('desktop.appearance', { theme });
    transitionTheme(previous);
  },
});

// The logs viewer is hosted directly in its workbench tab body.
const logsController = createLogsPane();
const logsPane = logsController.element;

const promptOverlay = createDesktopPromptOverlay(
  appRoot,
  projectSessions.runtime,
  (key) => {
    if (
      !shell.open.includes(key) ||
      projectSessions.get(key)?.host$.get()?.project.key !== key
    )
      return null;
    return projectWorkbenches.get(key)?.hasUnsavedChanges() ?? null;
  },
);
const confirmDiscard = createDiscardChangesDialog(appRoot);
applyTheme();

function shellWorkspaceToolbarTemplate(
  projects: readonly RailProject[],
): TemplateResult {
  const activeProject = projects.find(
    (project) => project.display.key === shell.active,
  );
  // The sidebar is the only home for the rail's per-run pending-approval
  // badge (RunTabs.ts). Collapsing it removes that cue entirely, so a
  // call held at the approval gate — often on a workflow's child run, not
  // the one on screen, or in a project not shown — can stall with zero
  // visible affordance. Surface the same signal on the toggle that
  // reopens the rail.
  const sidebarCollapsed = shellState().sidebarCollapsed;
  const sidebarToggle = revealButton(
    sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar',
    sidebarCollapsed &&
      projects.some((project) => project.view.requests.length > 0),
    (label) =>
      renderIconActionButton({
        id: 'shellSidebarToggle',
        icon: 'table-columns',
        label,
        size: 's',
        onClick: () =>
          currentWorkbench().updateState(toggleSidebar(shellState())),
      }),
  );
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
  if (applyingProjectList || shellState().sidebarCollapsed) return;
  const width = measuredSplitPosition(event);
  if (width == null) return;
  projectWorkbenches
    .get(shell.active)
    ?.updateState(setSidebarWidth(shellState(), width));
}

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

function shellTemplate(projects: readonly RailProject[]): TemplateResult {
  const { sidebarCollapsed, sidebarWidth } = shellState();

  return html`
    <div class="desktop-app">
      ${shellWorkspaceToolbarTemplate(projects)}
      <wa-split-panel
        class="shell-frame ${sidebarCollapsed ? 'shell-frame-collapsed' : ''}"
        orientation="horizontal"
        primary="start"
        position-in-pixels=${sidebarCollapsed ? 0 : sidebarWidth}
        ?disabled=${sidebarCollapsed}
        @wa-reposition=${rememberSidebarWidth}
      >
        <div
          slot="start"
          class="shell-sidebar-slot"
          ?hidden=${sidebarCollapsed}
        >
          ${
            sidebarCollapsed
              ? nothing
              : shellSidebarTemplate(
                  {
                    projects,
                    recent: recentProjects ?? [],
                    shell,
                    commandsTitle,
                  },
                  {
                    onNewTask: returnToLauncher,
                    onBot: openBot,
                    onBotHistory: () => palette.showBotHistory(),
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
                    onProjectAction: projectRail.runProjectAction,
                    onOpenSettings: () => settingsDialog.open(),
                  },
                )
          }
        </div>
        <div slot="end" class="shell-frame-main-panel">
          <div class="shell-workspace-layout">
            ${projectWorkbenchesTemplate()}
          </div>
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

function rerenderShell(): void {
  if (nextPaint !== undefined) cancelAnimationFrame(nextPaint);
  nextPaint = undefined;
  if (applyingProjectList) return;
  const project = projectWorkbenches.get(shell.active);
  const visible = visibleConversation();
  if (visible !== displayed) {
    displayed = visible;
    projectSessions.markSeen(visible);
  }
  const projects = railProjects();
  projectRail.revealSidebarForOffScreenRequest(projects, visible);
  const conversation = project?.conversationView;
  if (conversation) {
    conversation.origins = projects.find(
      ({ display }) => display.key === visible,
    )?.origins;
    conversation.showSession(
      visible === undefined ? undefined : projectSessions.get(visible),
    );
    if (conversation.surface?.shown._tag === 'New') {
      const byName = Map.groupBy(projects, ({ display }) => display.name);
      conversation.otherProjects = projects
        .filter(({ display }) => display.key !== shell.active)
        .map(({ display: { key, name, root } }) => ({
          label: byName.get(name)?.length === 1 ? name : (root ?? name),
          activate: () => {
            // Preserve a form already open (including a proposal edit).
            // From a run, select the launcher without clearing its draft.
            if (projectSessions.get(key)?.surface$.get().shown._tag === 'Run')
              projectSessions.act(key, { kind: 'select', runId: null });
            else showConversation(key);
          },
        }));
    }
  }
  const startupStatus =
    draining === null
      ? 'Opening your projects…'
      : draining.remainingTasks === 0
        ? 'Finishing the update…'
        : draining.remainingTasks === null
          ? 'Waiting for earlier tasks to finish…'
          : `Waiting for ${formatResultCount(draining.remainingTasks, 'task')} to finish…`;
  render(
    project
      ? shellTemplate(projects)
      : recentProjects === undefined
        ? html`
            <div class="desktop-startup">
              ${unsafeSVG(TEXRA_MARK_SVG)}
              <div role="status" aria-atomic="true">
                ${waSpinner()}
                <span>${startupStatus}</span>
              </div>
            </div>
          `
        : noWorkspacePlaceholder,
    appRoot,
  );
}

function reportRuntimeFailure(error: unknown): void {
  console.error('TeXRA desktop renderer failure', error);
  const shouldReload = window.confirm(
    `TeXRA encountered an unexpected error.\n\n${toErrorMessage(error)}\n\nReload TeXRA now?`,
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
  runInMain: (command) => {
    postToMain({ command });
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
  botHistory: () => {
    const bot = railProjects().find(({ display }) => display.bot);
    if (!bot) return [];
    const {
      display: { key },
      view,
      origins,
    } = bot;
    const historyId = projectSessions.get(key)?.view$.get().historyId;
    return topRuns(view)
      .toSorted(
        (a, b) =>
          Number(needsUser(b)) - Number(needsUser(a)) ||
          b.lastTimestamp - a.lastTimestamp,
      )
      .map((run) => {
        const origin = origins?.get(run.id);
        return {
          id: run.id,
          label: run.title,
          category: needsUser(run) ? 'Waiting for input' : 'Bot history',
          icon: origin?.icon ?? BOT_ICON,
          detail: [
            origin?.label ?? run.messageSource?.service ?? run.modelLabel,
            formatShortDateTime(run.lastTimestamp),
          ]
            .filter(Boolean)
            .join(' · '),
          run: () =>
            projectSessions.act(key, {
              kind: 'select',
              runId: run.id,
              target: historyId
                ? { historyId, createdAt: run.createdAt }
                : undefined,
            }),
        };
      });
  },
  platform: rendererPlatform,
});
document.body.append(palette.element);

// Clear the active run so the conversation shell shows its empty state.
function returnToLauncher(): void {
  if (!hasWorkspace()) return openBot();
  projectSessions.act(shell.active, { kind: 'selectNew' });
}

const routeMessage = createMessageRoutes({
  settings: settingsDialog.receive,
  'desktop:slack:state': (page) => {
    settingsDialog.showSlack(page);
    const { connection } = page;
    slackThreads = connection
      ? page.threads.map(({ run, direct, channelName }) => {
          const place = direct
            ? 'DM'
            : channelName
              ? `#${channelName}`
              : 'channel';
          const label = `Slack ${place}`;
          return {
            run,
            origin: {
              label,
              icon: 'brand-slack',
              description: `${label} in ${connection.name}`,
              open: (url) =>
                url
                  ? postToMain({
                      command: DESKTOP_SHELL_COMMANDS.OPEN_LINK,
                      url,
                    })
                  : postToMain({
                      command: 'desktop:slack',
                      action: 'open',
                      run,
                    }),
            },
          };
        })
      : [];
    schedulePaint();
  },
  // A native menu click. Every command acts on the shown project's
  // workbench, so none runs before the project list arrives.
  'desktop:runCommand': (message) => {
    if (projectWorkbenches.has(shell.active)) {
      dispatchDesktopCommand(message.id, desktopRendererCommandActions);
    }
  },
  'desktop:workspace:filesChanged': (message) => {
    projectWorkbenches
      .get(message.session)
      ?.workbench.refresh('files', 'editor');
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
      if (previousKey !== message.activeKey)
        projectWorkbenches
          .get(previousKey)
          ?.conversationView?.showSession(undefined);
      setShell({
        active: message.activeKey,
        open,
        collapsed: shell.collapsed.filter((key) => open.includes(key)),
      });
      const sessions = projectSessions.sync(shell.active, ...open);
      for (const [key, project] of projectWorkbenches) {
        if (sessions.has(key)) continue;
        project.dispose();
        projectWorkbenches.delete(key);
      }
      for (const key of sessions) {
        if (projectWorkbenches.has(key)) continue;
        const project = createProjectWorkbench({
          session: key,
          surfaces: projectSessions,
          storage: rendererState,
          logsPane,
          isActive: () => shell.active === key,
          confirmDiscard,
          onLayoutChanged: layoutChanged,
        });
        projectWorkbenches.set(key, project);
        project.setTheme(currentTheme());
      }
    } finally {
      applyingProjectList = false;
    }
    rerenderShell();
    // The active dock can restore its layout once its element is in the page.
    const project = currentWorkbench();
    project.workbench.syncState();
    layoutChanged(shell.active, project.getState());
    // The page shows the open projects: what a test's launch waits for. The
    // page itself loads before the main process has opened them.
    document.body.dataset.desktopReady = 'true';
    if (previousKey !== message.activeKey) settingsDialog.remount();
  },
});
resolveDesktopPushes().onMessage(routeMessage);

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

// A web link in a message opens in the user's browser. Left to the window
// it would be a navigation, which the window refuses for every host but its
// own allowed few, so the click would do nothing.
appRoot.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  const link = getComposedPathElement(event, 'a', HTMLAnchorElement);
  if (!link || !getComposedPathElement(event, '.markdown-content', HTMLElement))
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
postToMain({ command: 'desktop:slack', action: 'read' });

// The renderer owns editor dirtiness. The window-wide veto covers all projects,
// not just the one a project-close request asks about.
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
    // The preload detaches both push channels on unload.
    shortcuts.dispose();
    for (const project of projectWorkbenches.values()) project.dispose();
    projectWorkbenches.clear();
    projectSessions.dispose();
  },
  { once: true },
);
