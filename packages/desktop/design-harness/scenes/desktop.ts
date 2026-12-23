// Desktop scenes: the real rail, workbench, and pane templates over folded
// SessionViews (one per project), never hand-built run fixtures. Screenshots
// of these are the verification for the desktop boards.
import { signal } from '@lit-labs/signals';
import { html, nothing, render, type TemplateResult } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { createDockview, type DockviewApi } from 'dockview';
import 'dockview/dist/styles/dockview.css';
import '@desktop/renderer/dockStyles.css';
import { dockTab } from '@desktop/renderer/dockControls';

import { createPdfPane } from '@desktop/renderer/pdfPane.js';
import { createReviewPane } from '@desktop/renderer/reviewPane.js';
import {
  shellSidebarTemplate,
  shellStatusBarTemplate,
  type RailProject,
} from '@desktop/renderer/desktopShell.js';
import type { WorkbenchTab } from '@desktop/shared/desktopShellState.js';
import type { Shell } from '@desktop/renderer/shell';
import {
  runViewOf,
  MESSAGE_TYPES,
  type RunId,
  type RunView,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import {
  BOARD_NOW,
  buildScenario,
  CHILD,
  emptyView,
  fanOutView,
  viewOf,
  local,
  ALL_RUNS,
  tail,
} from '@test/shared/session/fanOutScenario';
import type { PlanUsage } from '@texra-ai/worldline/schemas';
import { emptySurface, type Surface } from '@texra/shared/session/surface';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// ── fixtures: three projects, three folded views ────────────────────────────

/** The fan-out with nothing waiting: the same replay with no request. */
function runningOnlyView(): SessionView {
  return viewOf([...buildScenario().pending, local(ALL_RUNS)]);
}

/**
 * The fan-out with a chat on `search`: the shared fixture carries no
 * transcript rows on a tool-use run, and the desktop boards show that
 * run's conversation, so the child gets a user turn, two tool rows, and
 * the reply, all before its bash approval.
 */
function withConversation(): SessionView {
  const scenario = buildScenario();
  const { log } = scenario;
  const before = log.events.length;
  // The chat lands three minutes ago, after the child started (BOARD_NOW).
  const CHAT = BOARD_NOW - 3 * 60_000;
  log.emit(CHILD, CHAT, {
    type: 'log',
    level: 'info',
    messageType: MESSAGE_TYPES.USER_MESSAGE,
    message: 'what should we do next',
  });
  const tool = (
    at: number,
    logId: string,
    toolName: string,
    input: Record<string, string>,
    output: string,
  ) => {
    log.emit(CHILD, at, { type: 'tool.start', logId, toolName, input });
    log.emit(CHILD, at, {
      type: 'tool.end',
      logId,
      status: 'completed',
      result: { status: 'executed', output },
    });
  };
  tool(
    CHAT + 10,
    'chat-bash',
    'bash',
    { command: 'git status && echo "--- LOG ---" && git log -n 5' },
    'On branch main\nnothing to commit, working tree clean',
  );
  tool(
    CHAT + 20,
    'chat-glob',
    'glob',
    { pattern: '*' },
    'Found 18 files for "*" in .',
  );
  log.emit(CHILD, CHAT + 30, {
    type: 'log',
    level: 'info',
    messageType: MESSAGE_TYPES.MODEL_RESPONSE,
    message:
      'Two candidates for the next step. Section 2 still cites the retracted ' +
      'Palomar registry, and the soundness proof in Appendix B has an ' +
      "unproven lemma the reviewer flagged. I'd start with the citation fix " +
      'since it blocks the resubmission.',
  });
  const chat = log.events.slice(before).map(tail);
  return viewOf([
    ...scenario.pending,
    ...chat,
    local(ALL_RUNS, scenario.requests),
  ]);
}

/** A project's key and name as the rail shows them. */
export const display = (key: string, name: string) => ({ key, name });

export function project(
  { key, name }: { readonly key: string; readonly name: string },
  view: SessionView,
  selected: RunId | null = null,
) {
  const surface: Surface = {
    ...emptySurface(key),
    shown:
      selected === null ? { _tag: 'New' } : { _tag: 'Run', runId: selected },
  };
  return {
    display: { name },
    view: view.listing,
    run: runViewOf(view.listing, selected),
    snapshots: signal(view),
    surface,
  };
}

const LP = { key: 'LP', name: 'LDT-Lean-Paper' };
const CT = { key: 'CT', name: 'CoolingTNS' };
const TN = { key: 'TN', name: 'TNLean' };
const CO = { key: 'CO', name: 'coauthor' };

export const shellOf = (
  active: string,
  open: readonly string[],
  collapsed: readonly string[] = open.filter((key) => key !== active),
): Shell => ({ active, open, collapsed });

const noop = () => {};

// ── real chrome over the fixtures ─────────────────────────────────────────

export const rail = (projects: readonly RailProject[], shell: Shell) =>
  shellSidebarTemplate(
    {
      projects,
      recent: [],
      shell,
      commandsTitle: 'Commands - ⌘K',
    },
    {
      onNewTask: noop,
      onBot: noop,
      onBotHistory: noop,
      onNextRequest: noop,
      onOpenCommands: noop,
      onOpenFolder: noop,
      onOpenRecent: noop,
      onSelectProject: noop,
      onProjectAction: noop,
      onToggleProject: noop,
      onOpenSettings: noop,
    },
  );

const iconBtn = (name: Parameters<typeof waIcon>[0], label: string) =>
  html`<wa-button
    appearance="plain"
    size="s"
    class="shell-header-button action-icon-button"
    aria-label=${label}
    title=${label}
    >${waIcon(name)}</wa-button
  >`;

/** The conversation pane as `main.ts` composes it: the header row carries
 *  the sidebar toggle and the side-panel toggle (the
 *  run's own stop and menu live in its run header), then the conversation
 *  shell's pieces for the selected run. */
export const conversationPane = (
  active: ReturnType<typeof project>,
  body: TemplateResult | typeof nothing,
  dock: TemplateResult | typeof nothing = nothing,
) =>
  html`<main class="shell-conversation" aria-label="Task conversation">
    <header class="shell-header">
      <span class="shell-status-button"
        >${iconBtn('chevron-left', 'Hide sidebar')}</span
      >
      ${iconBtn('picture-in-picture', 'Toggle Side Panel')}
    </header>
    <div class="shell-conversation-body">
      <section class="shell-conversation-pane" data-pane="conversation">
        <div class="h-conv-col">${body}</div>
        <div class="h-dock">
          ${dock}
          <session-composer
            .run=${active.run ?? null}
            .parent=${runViewOf(active.view, active.run?.parentId)}
            .snapshots=${active.snapshots}
            .surface=${active.surface}
          ></session-composer>
        </div>
      </section>
    </div>
  </main>`;

/** What `progress-app` puts in the column for a selected run: its header
 *  (label, ancestors path, status) over its transcript. */
export const transcriptBody = (
  { view, snapshots, surface }: ReturnType<typeof project>,
  run: RunView,
) =>
  html`<run-header .run=${run} .view=${view}></run-header>
    <stage-list
      .run=${run}
      .snapshots=${snapshots}
      .controls=${surface.runs}
      .tools=${{ icons: {}, terminalOutput: [] }}
    ></stage-list>`;

const pdfPane = createPdfPane({ openExternally: () => undefined });
// The static board embeds the real docking controls; Electron journeys own
// resource and persistence verification for this layout.
const workbench = (
  session: string,
  tabs: readonly WorkbenchTab[],
  activeId: string,
  content: TemplateResult | HTMLElement,
) => {
  let api: DockviewApi | undefined;
  return html`<div
    class="shell-dock"
    data-session=${session}
    ${ref((host) => {
      if (!host) {
        api?.dispose();
        return;
      }
      api = createDockview(host as HTMLElement, {
        theme: { name: 'texra', className: 'dockview-theme-texra' },
        createComponent: ({ id }) => {
          const element = document.createElement('div');
          element.className = 'shell-dock-surface';
          render(
            id === activeId
              ? content
              : tabs.find((tab) => tab.id === id)?.title,
            element,
          );
          return { element, init() {} };
        },
        createTabComponent: ({ id }) =>
          dockTab(id, {
            api: () => api!,
            tab: (id) => tabs.find((tab) => tab.id === id),
            isDirty: () => false,
            open: noop,
            close: (id) => api?.getPanel(id)?.api.close(),
          }),
        defaultTabComponent: 'texra',
      });
      for (const tab of tabs)
        api.addPanel({ id: tab.id, title: tab.title, component: 'surface' });
      api.getPanel(activeId)?.api.setActive();
    })}
  ></div>`;
};

export const desktopFrame = (cols: string, ...panes: TemplateResult[]) =>
  html`<div
    class="h-desktop"
    id="frame"
    style="grid-template-columns:${cols};grid-template-rows:minmax(0,1fr) auto"
  >
    ${panes}
  </div>`;

/** Two plans' quotas as a host snapshot carries them: one near its limit. */
const PLAN_USAGE: PlanUsage[] = [
  {
    plan: 'chatgpt-subscription',
    at: BOARD_NOW - 40_000,
    windows: [
      { name: 'five_hour', percentUsed: 82, resetAt: BOARD_NOW + 5_400_000 },
      { name: 'weekly', percentUsed: 31, resetAt: BOARD_NOW + 400_000_000 },
    ],
  },
  {
    plan: 'kimi-code-subscription',
    at: BOARD_NOW - 200_000,
    windows: [
      { name: 'weekly', percentUsed: 12, resetAt: BOARD_NOW + 500_000_000 },
    ],
  },
];

// ── scenes ────────────────────────────────────────────────────────────────

/** Plan 3: projects as sections; the selected conversation (the fixture's
 *  chat transcript is the child's); the PDF in the workbench. */
function sceneDesktopProjects(): TemplateResult {
  const lp = project(LP, withConversation(), CHILD);
  const projects = [
    lp,
    project(CT, runningOnlyView()),
    project(TN, fanOutView()),
  ];
  const { run } = lp;
  const pdf = {
    id: 'workbench:pdf:file:///paper/main.pdf',
    kind: 'pdf',
    title: 'main.pdf',
    target: 'file:///paper/main.pdf',
    build: 1,
  } as const satisfies WorkbenchTab;
  const tabs: readonly WorkbenchTab[] = [
    pdf,
    {
      id: 'workbench:editor:/paper/section2.tex',
      kind: 'editor',
      title: 'section2.tex',
      target: '/paper/section2.tex',
    },
    { id: 'workbench:terminal:1', kind: 'terminal', title: 'Terminal' },
  ];
  return desktopFrame(
    '288px minmax(0,1fr) 440px',
    rail(projects, shellOf('LP', ['LP', 'CT', 'TN'])),
    conversationPane(lp, run ? transcriptBody(lp, run) : nothing),
    workbench(lp.surface.session, tabs, pdf.id, pdfPane.elementFor(pdf)),
    html`<div style="grid-column:1/-1">
      ${shellStatusBarTemplate({
        active: lp.surface.session,
        planUsage: PLAN_USAGE,
      })}
    </div>`,
  );
}

/** The rail with one project open: the sections layout already reads as the
 *  Plan 2 switcher card (mark, name, folder, badge, Add project). */
function sceneDesktopOneProject(): TemplateResult {
  const lp = project(LP, withConversation(), CHILD);
  const projects = [lp];
  const { run } = lp;
  return desktopFrame(
    '288px minmax(0,1fr)',
    rail(projects, shellOf('LP', ['LP'])),
    conversationPane(lp, run ? transcriptBody(lp, run) : nothing),
  );
}

/** An empty project shows its launcher. Other projects stay collapsed, and
 *  the one with a pending request shows an amber badge on its toggle. */
function sceneDesktopEmptyProject(): TemplateResult {
  const co = project(CO, emptyView());
  const projects = [
    co,
    project(CT, runningOnlyView()),
    project(TN, fanOutView()),
  ];
  return desktopFrame(
    '288px minmax(0,1fr)',
    rail(projects, shellOf('CO', ['CO', 'CT', 'TN'])),
    conversationPane(
      co,
      html`<new-task-hero .projectName=${co.display.name}></new-task-hero>`,
    ),
  );
}

/** The window at 900 px: the rail keeps its 288 px and the conversation
 *  column takes what is left; the workbench is closed. */
function sceneDesktopNarrow(): TemplateResult {
  const lp = project(LP, withConversation(), CHILD);
  const projects = [
    lp,
    project(CT, runningOnlyView()),
    project(TN, fanOutView()),
  ];
  const { run } = lp;
  return html`<div
    class="h-desktop"
    id="frame"
    style="grid-template-columns:288px minmax(0,1fr);width:900px"
  >
    ${rail(projects, shellOf('LP', ['LP', 'CT', 'TN']))}
    ${conversationPane(lp, run ? transcriptBody(lp, run) : nothing)}
  </div>`;
}

// The Review pane over three pending edits in two folders, the
// last opened (proofs.tex) selected: the changed-files tree beside the diff.
function sceneDesktopReview(): TemplateResult {
  const frame = document.createElement('div');
  frame.id = 'frame';
  frame.style.cssText = 'width:900px;height:420px';
  const draw = (): void => {
    render(
      html`<section class="desktop-review-pane">
        ${pane.content(undefined)}
      </section>`,
      frame,
    );
  };
  const pane = createReviewPane(draw);
  const review = (path: string, original: string, proposed: string) => ({
    session: 'LP',
    command: 'desktop:showDiff' as const,
    previewId: path,
    title: `Compare ${path.split('/').at(-1)}`,
    displayPath: path,
    originalText: original,
    proposedText: proposed,
    additions: 1,
    deletions: 1,
    language: 'latex',
  });
  pane.open(
    review(
      'paper.tex',
      '\\section{Intro}\nold body\n',
      '\\section{Intro}\nnew body\n',
    ),
  );
  pane.open(
    review('sections/method.tex', 'We prove it.\n', 'We prove the lemma.\n'),
  );
  pane.open(
    review('sections/appendix/proofs.tex', 'Proof.\n', 'Proof sketch.\n'),
  );
  return html`${frame}`;
}

export const desktopScenes: Record<string, () => TemplateResult> = {
  'desktop-review': sceneDesktopReview,
  'desktop-projects': sceneDesktopProjects,
  'desktop-one-project': sceneDesktopOneProject,
  'desktop-empty-project': sceneDesktopEmptyProject,
  'desktop-narrow': sceneDesktopNarrow,
};
