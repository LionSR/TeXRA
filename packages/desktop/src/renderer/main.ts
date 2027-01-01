import { Equal, Schema } from 'effect';
import {
  decodingDefault,
  formatResultCount,
  joinFacts,
  needsUser,
  topRuns,
  selectedRunOf,
  type RunId,
  type SelectedRunSchema,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
// Before the token sheets, so the faces are registered when they resolve.
import '@fontsource-variable/geist';
import '@fontsource-variable/jetbrains-mono';

import './styles.css';
import '@ui/styles/documentStyles';
import './monacoStyles';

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

import { ageOf, formatRelativeTime } from '@ui/copy/format';
import { RUN_SECTIONS, statusGlyph } from '@ui/copy/runStatus';
import { compareTasks, taskHeading, taskSection } from '@ui/copy/taskHistory';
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
import { themeIsDark } from '@ui/wa/waColorScheme';
import { FATAL_ERROR_HEADLINE } from '@ui/copy/fatalError';
import { TEXRA_MARK_SVG } from '@ui/copy/texraMark';
import { applyHostBodyTheme } from './hostTheme';
import { formatDesktopAccelerator } from '../shared/accelerators';
import { osPlatformOf } from '@texra/shared/osPlatform';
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
  type DesktopUpdate,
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

// Renderer state survives a reload in `localStorage`. Unreadable state falls
// back to the default and a refused write goes unsaved, both loudly.
const rendererState: KeyValueStore = {
  get(key) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw === null ? undefined : JSON.parse(raw);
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
  // Forced colors follow the system's polarity, whatever the preference.
  if (forcedColors.matches)
    return darkScheme.matches
      ? DESKTOP_THEME_KIND.HIGH_CONTRAST
      : DESKTOP_THEME_KIND.HIGH_CONTRAST_LIGHT;
  const dark =
    themePreference === 'dark' ||
    (themePreference === 'system' && darkScheme.matches);
  return dark ? DESKTOP_THEME_KIND.DARK : DESKTOP_THEME_KIND.LIGHT;
}
function applyTheme(): void {
  const theme = currentTheme();
  const dark = themeIsDark(theme);
  // light-dark() tokens and native form controls follow the chosen appearance.
  // Under forced colors, hand nativeTheme back to `system`.
  document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  applyHostBodyTheme(theme);
  for (const project of projectWorkbenches.values()) project.setTheme(theme);
  postToMain({
    command: DESKTOP_SHELL_COMMANDS.SET_THEME,
    preference: forcedColors.matches ? 'system' : themePreference,
    dark,
  });
}
darkScheme.addEventListener('change', applyTheme);
forcedColors.addEventListener('change', applyTheme);

// The open projects and the one shown come from the main process; the collapsed
// set is the rail's own and persists.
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
let desktopUpdate: DesktopUpdate = null;
/** Set while a projects message is applied, which is synchronous: a layout
 *  or render signal that a disposal or adoption raises meanwhile would paint
 *  an intermediate owner. A callback the browser schedules (a frame, a
 *  resize) never runs inside it. */
let applyingProjectList = false;
// The no-workspace session is never among the open projects.
const hasWorkspace = () =>
  recentProjects === undefined || shell.open.includes(shell.active);
function setShell(next: Shell): void {
  if (!Equal.equals(shell.collapsed, next.collapsed))
    rendererState.update('shell', { collapsed: next.collapsed });
  shell = next;
  rerenderShell();
}
// One session view, surface and host snapshot per open project: what the rail,
// the conversation, the palette and the chrome read.
const sessionWire = resolveSessionWire();
const desktopPushes = resolveDesktopPushes();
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
    const display = session?.host$.get()?.project;
    if (!session || !display) return [];
    const surface = session.surface$.get();
    const { listing: view } = session.view$.get();
    const origins = display.bot
      ? new Map<RunId, ConversationOrigin>()
      : undefined;
    if (origins)
      for (const { run, origin } of slackThreads)
        if (selectedRunOf(session.view$.get(), run))
          origins.set(run.runId, origin);
    return [{ display, view, surface, origins }];
  });

const platform = osPlatformOf(desktopPushes.platform);
document.body.dataset.desktopPlatform = platform;
// The palette button's tooltip: the command's name with its shortcut.
const paletteShortcut = desktopCommandPaletteShortcut(platform);
const paletteAccelerator = formatDesktopAccelerator(
  paletteShortcut.accelerator,
  platform,
);
const commandsTitle = paletteAccelerator
  ? `${paletteShortcut.label} - ${paletteAccelerator}`
  : paletteShortcut.label;

const projectWorkbenches = new Map<
  string,
  ReturnType<typeof createProjectWorkbench>
>();
const projectRail = createProjectRail({
  shell: () => shell,
  sessions: projectSessions,
  workbenches: projectWorkbenches,
});
function visibleConversation(): string | undefined {
  const project = projectWorkbenches.get(shell.active);
  return project?.workbench.isVisible('agent') ? project.session : undefined;
}
// The session whose question cards the shell last showed. Dockview can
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
  logsPane.setActive(project.workbench.isVisible('logs'));
  const next = project.getState();
  if (
    previous.sidebarCollapsed !== next.sidebarCollapsed ||
    previous.sidebarWidth !== next.sidebarWidth ||
    visibleConversation() !== displayed
  )
    schedulePaint();
}

function showKind(kind: 'files' | 'terminal'): void {
  currentWorkbench().workbench.showKind(kind);
}

function openBot(): void {
  postToMain({ command: DESKTOP_PROJECT_COMMANDS.OPEN_BOT });
}

function openFolder(): void {
  postToMain({ command: DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER });
}

const noWorkspacePlaceholder: HTMLElement = document.createElement('section');
{
  // Bot creates its working folder on demand.
  noWorkspacePlaceholder.className = 'desktop-empty-workspace';
  render(
    html`
      <section class="desktop-empty-workspace-panel">
        <div class="shell-empty-icon icon-surface">
          ${waIcon(desktopCommandIcon(DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER))}
        </div>
        <h1 class="page-title">What would you like to do?</h1>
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
            onClick: openFolder,
          })}
        </div>
      </section>
    `,
    noWorkspacePlaceholder,
  );
}

const settingsDialog = createDesktopSettingsDialog(appRoot, {
  sessionKey: () => shell.active,
  session: () => projectSessions.get(shell.active),
  getTheme: () => themePreference,
  setTheme: (theme) => {
    const previous = currentTheme();
    themePreference = theme;
    rendererState.update('desktop.appearance', { theme });
    // Cross-fade the whole window, canvas widgets and shadow roots included.
    if (previous === currentTheme() || reducedMotion.matches) applyTheme();
    else document.startViewTransition(applyTheme);
  },
});

const logsPane = createLogsPane();

const promptOverlay = createDesktopPromptOverlay(
  appRoot,
  projectSessions.runtime,
  (key) => {
    if (!shell.open.includes(key) || !projectSessions.get(key)?.host$.get())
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
    (project) => project.surface.session === shell.active,
  );
  // The rail marks the runs that wait for an answer. While it is hidden, its
  // toggle says so.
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
        onClick: () =>
          currentWorkbench().updateState(toggleSidebar(shellState())),
      }),
  );
  const viewButton = (
    id: string,
    kind: 'agent' | 'files' | 'terminal',
    onClick: () => void,
  ) =>
    renderLabeledActionButton({
      id,
      text: WORKBENCH_KIND_META[kind].label,
      icon: WORKBENCH_KIND_META[kind].icon,
      kind: 'ghost',
      className: 'is-compact',
      disabled: !hasWorkspace(),
      onClick,
    });
  return html`
    <header class="shell-workspace-toolbar">
      ${sidebarToggle}
      <span class="shell-workspace-project truncate"
        >${activeProject?.display.name ?? 'TeXRA'}</span
      >
      <nav class="shell-view-switch" aria-label="Project views">
        ${viewButton('shellToggleAgent', 'agent', () =>
          currentWorkbench().workbench.openKind('agent'),
        )}
      </nav>
      <div class="shell-workspace-tools">
        ${viewButton('shellToggleSidePanel', 'files', () => showKind('files'))}
        ${viewButton('shellToggleTerminalPanel', 'terminal', () =>
          showKind('terminal'),
        )}
      </div>
    </header>
  `;
}

function rememberSidebarWidth(event: Event): void {
  if (applyingProjectList || shellState().sidebarCollapsed) return;
  if (!(event.currentTarget instanceof WaSplitPanel)) return;
  const width = event.currentTarget.positionInPixels;
  // A panel not laid out yet reports NaN or Infinity, and again once it is.
  if (!Number.isFinite(width)) return;
  projectWorkbenches
    .get(shell.active)
    ?.updateState(setSidebarWidth(shellState(), width));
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
                    update: desktopUpdate && {
                      ...desktopUpdate,
                      onClick: () =>
                        postToMain({
                          command: DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES,
                        }),
                    },
                  },
                  {
                    onNewTask: returnToLauncher,
                    onBot: openBot,
                    onBotHistory: () => palette.showBotHistory(),
                    onNextRequest: () => projectRail.showNextRequest(projects),
                    onOpenCommands: () => palette.open(),
                    onOpenFolder: openFolder,
                    onOpenRecent: (root) =>
                      postToMain({
                        command: DESKTOP_PROJECT_COMMANDS.OPEN_RECENT,
                        root,
                      }),
                    // The name of the project on screen leads to its page.
                    onSelectProject: (key) =>
                      key === shell.active
                        ? projectSessions.act(key, { kind: 'selectNew' })
                        : selectProject(key),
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
            ${repeat(
              projectWorkbenches.values(),
              (open) => open.session,
              (open) =>
                html`<div
                  class="shell-project-workbench"
                  data-session=${open.session}
                  ?hidden=${open.session !== shell.active}
                >
                  ${open.workbench.element}
                </div>`,
            )}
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
      ({ surface }) => surface.session === visible,
    )?.origins;
    conversation.showSession(
      visible === undefined ? undefined : projectSessions.get(visible),
    );
    if (conversation.surface?.shown._tag === 'New') {
      const byName = Map.groupBy(projects, ({ display }) => display.name);
      conversation.otherProjects = projects
        .filter(({ surface }) => surface.session !== shell.active)
        .map(({ display: { name, root }, surface: { session: key } }) => ({
          label: byName.get(name)?.length === 1 ? name : (root ?? name),
          activate: () => {
            // Preserve a form already open.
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
    `${FATAL_ERROR_HEADLINE}.\n\n${toErrorMessage(error)}\n\nReload TeXRA now?`,
  );
  if (shouldReload) window.location.reload();
}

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

const desktopRendererCommandActions: DesktopCommandActions = {
  showLauncher: returnToLauncher,
  showLogs: () => currentWorkbench().workbench.openKind('logs'),
  showSettings: settingsDialog.open,
  runInMain: (command) => postToMain({ command }),
  saveFile: () => currentWorkbench().saveActiveEditor(),
  showTerminal: () => showKind('terminal'),
  showFiles: () => showKind('files'),
  switchProject: () =>
    palette.showProjects(
      railProjects().filter(({ surface }) => surface.session !== shell.active),
      selectProject,
    ),
};
const shortcuts = createDesktopShortcutRegistry({
  actions: desktopRendererCommandActions,
  openCommands: () => palette.open(),
  platform,
});
const palette = createDesktopCommandPalette({
  actions: desktopRendererCommandActions,
  tasks: (only) => {
    const now = Date.now();
    return railProjects()
      .filter(({ display }) => only !== 'bot' || display.bot)
      .flatMap(({ display, surface: { session }, view, origins }) => {
        const historyId = projectSessions.get(session)?.view$.get().historyId;
        return topRuns(view).map((run) => ({
          run,
          display,
          session,
          origin: origins?.get(run.id),
          target: historyId
            ? { historyId, createdAt: run.createdAt }
            : undefined,
        }));
      })
      .toSorted((a, b) => compareTasks(a.run, b.run))
      .map(({ run, display, session, origin, target }) => ({
        id: run.id,
        label: run.title,
        category: taskHeading(run, now),
        icon: needsUser(run)
          ? statusGlyph(RUN_SECTIONS[taskSection(run)])
          : (origin?.icon ?? (display.bot ? BOT_ICON : 'comment')),
        detail: joinFacts([
          origin?.label ??
            run.messageSource?.service ??
            (only === 'bot' ? run.modelLabel : display.name),
          formatRelativeTime(ageOf(run.lastTimestamp, now), 'compact'),
        ]),
        run: () =>
          projectSessions.act(session, {
            kind: 'select',
            runId: run.id,
            target,
          }),
      }));
  },
  platform,
});
document.body.append(palette.element);

function returnToLauncher(): void {
  if (!hasWorkspace()) return openBot();
  projectSessions.act(shell.active, { kind: 'selectNew' });
}

const routeMessage = createMessageRoutes({
  'desktop:settings': settingsDialog.receive,
  'desktop:slack:state': (page) => {
    settingsDialog.showSlack(page);
    const { connection } = page;
    slackThreads = connection
      ? page.threads.map(({ run, place }) => {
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
    if (projectWorkbenches.has(shell.active))
      dispatchDesktopCommand(message.id, desktopRendererCommandActions);
  },
  'desktop:workspace:filesChanged': (message) =>
    projectWorkbenches
      .get(message.session)
      ?.workbench.refresh('files', 'editor'),
  'desktop:openSettings': (message) => settingsDialog.open(message.tab),
  [DESKTOP_SHELL_COMMANDS.UPDATE_STATUS]: ({ status }) => {
    settingsDialog.showUpdates(status);
    desktopUpdate = status.update;
    rerenderShell();
  },
  'desktop:setLog': (message) => logsPane.applySnapshot(message),
  'desktop:showDiff': (message) => {
    const project = projectWorkbenches.get(message.session);
    project?.reviewPane.open(message);
    project?.workbench.openKind('review');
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
          logsPane: logsPane.element,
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
    // What a test's launch waits for.
    document.body.dataset.desktopReady = 'true';
    if (previousKey !== message.activeKey) settingsDialog.remount();
  },
});
desktopPushes.onMessage(routeMessage);

// The project an event came from: the nearest `data-session` on its path.
function sessionOf(event: Event): string | undefined {
  for (const node of event.composedPath()) {
    if (node instanceof HTMLElement && node.dataset.session)
      return node.dataset.session;
  }
  return undefined;
}

projectSessions.listen(appRoot, sessionOf);

// A clicked web link opens in the user's browser: the window refuses to
// navigate. (A middle click asks for a window instead, which main answers.)
document.addEventListener('click', (event) => {
  if (event.defaultPrevented || event.button !== 0) return;
  const link = getComposedPathElement(event, 'a', HTMLAnchorElement);
  if (!link) return;
  const url = URL.parse(link.href);
  if (url?.protocol !== 'http:' && url?.protocol !== 'https:') return;
  event.preventDefault();
  postToMain({ command: DESKTOP_SHELL_COMMANDS.OPEN_LINK, url: url.href });
});

postToMain({ command: DESKTOP_PROJECT_COMMANDS.REQUEST_PROJECTS });
postToMain({ command: 'desktop:slack', action: 'read' });

window.addEventListener('beforeunload', (event) => {
  if (
    ![...projectWorkbenches.values()].some((open) => open.hasUnsavedChanges())
  )
    return;
  event.preventDefault();
  event.returnValue = '';
});

window.addEventListener(
  'unload',
  () => {
    shortcuts.dispose();
    for (const project of projectWorkbenches.values()) project.dispose();
    projectWorkbenches.clear();
    projectSessions.dispose();
  },
  { once: true },
);
