/**
 * `<progress-app>`: the one conversation shell of the extension.
 * It is the root, the only element that holds the three records, and it
 * renders exactly one of two states from `shownRun(surface)`: the New task
 * empty state (hero, the context disclosure, the Active now strip, the
 * expanded composer) or the selected run's conversation, under one header
 * row: the run's own header when a run is selected. The Tasks drawer
 * docks alongside the conversation in a wide editor. Placed `embedded`,
 * a host's own chrome around the shell lists
 * the tasks and owns New task, Settings and the window items, so the shell
 * renders none of them, nor the Tasks drawer or the Active now strip.
 *
 * `view`, `surface`, and `host` are properties: the design harness assigns
 * fixtures to them, and the live host assigns its signals to the same
 * names. Every send leaves as a `runtime-request`, `host-request`, or
 * `surface-action` event with the command as its detail;
 * `SessionSurfaces.listen` installs one listener per event.
 */

// Third-party imports
import { signal } from '@lit-labs/signals';
import { runViewOf, getBasename, planOf } from '@texra-ai/worldline/schemas';
import { requestsForRun } from '@texra-ai/worldline/transcript';
import { String as Str } from 'effect';
import { html, LitElement, noChange, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';

import '@awesome.me/webawesome/dist/components/callout/callout.js';
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/divider/divider.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/resize-observer/resize-observer.js';
import type { WaResizeEvent } from '@awesome.me/webawesome/dist/events/resize.js';

// Local imports - shared webview
import '@ui/wa/spinner';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import { shownRun, type Surface } from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { LAUNCH_FILE_LISTS } from '@ui/copy/fileSelectConfigs';
import { DocumentFileTypeSchema } from '@texra/shared/launcher/fileTypes';
import { designTokens } from '@ui/styles';
import { renderFilterField } from '@ui/wa/filterField';
import {
  renderIconActionButton,
  renderIconActionButtonParts,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { registerTeXRAWebAwesomeIcons, waIcon } from '@ui/wa/webAwesomeIcons';
import { commandCatalogById } from '@texra/shared/commands/catalog';
import { requestErrorText } from '@ui/copy/requestErrors';
import { statusGlyph } from '@ui/copy/runStatus';

// Local imports - progress view frontend
import { progressAppStyles } from './progressAppStyles';
import './components/RunTabs';
import './components/RunConversation';
import './components/BackgroundTasksPanel';
import './components/ActivitySummary';
import './components/PlanView';
import './components/SessionBanners';
import './components/SessionComposer';
import './components/NewTaskHero';
import './components/LaunchAttachments';
import './components/SessionDrawer';
import './components/FileSelectGroup';
import './components/ProjectStarter';
import './components/WelcomePage';
import './components/RunHeader';
import { editedProposal } from './proposalEdit';
import type { ConversationOrigin, SessionSurface } from './sessionSurfaces';
import { windowAction } from './windowAction';
import { renderActionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';
import type {
  SessionListing,
  SessionView,
  RunView,
} from '@texra-ai/worldline/schemas';

registerTeXRAWebAwesomeIcons();

@customElement('progress-app')
export class ProgressApp extends LitElement {
  static override styles = [designTokens, progressAppStyles];

  // Only the transcript follows live text. The shell reads the stable
  // listing from the same complete batch.
  @state() private listing: SessionListing | null = null;
  private readonly snapshots = signal<SessionView | null>(null);

  set view(snapshot: SessionView | null) {
    this.listing = snapshot?.listing ?? null;
    this.snapshots.set(snapshot);
  }

  @property({ attribute: false }) surface: Surface | null = null;
  @property({ attribute: false }) host: HostSnapshot | null = null;
  /** Fixed by the document hosting this surface: the VS Code sidebar, its
   *  editor tab, or `embedded` in a host whose own chrome lists the tasks
   *  and owns New task, Settings and the window's commands. */
  @property() placement: 'sidebar' | 'editor' | 'embedded' = 'sidebar';

  /** Other open projects whose launch forms the host can show. */
  @property({ attribute: false }) otherProjects: readonly ActionMenuItem[] = [];
  @property({ attribute: false }) origins?: ReadonlyMap<
    RunView['id'],
    ConversationOrigin
  >;

  private readJobResult?: SessionSurface['readJobResult'];

  /** Show `session` as its records stand now, or nothing without one. A
   *  host's root calls this on every change of its sessions. */
  showSession(session: SessionSurface | undefined): void {
    this.readJobResult = session?.readJobResult;
    this.view = session?.view$.get() ?? null;
    this.surface = session?.surface$.get() ?? null;
    this.host = session?.host$.get() ?? null;
  }

  @state() private activityOpen = false;

  private closeActivity = (): void => {
    this.activityOpen = false;
    this.renderRoot.querySelector<HTMLElement>('#shell-activity')?.focus();
  };

  // A restored drawer must wait for the editor width. A wide editor
  // already has the list alongside the conversation.
  @state() private editorTasks?: 'dock' | 'drawer';

  private resizeEditor(event: WaResizeEvent): void {
    if (event.target !== event.currentTarget) return;
    const width = event.detail.entries[0].contentRect.width;
    this.editorTasks =
      width === 0 ? undefined : width >= 720 ? 'dock' : 'drawer';
  }

  private selectNew = (): void => {
    this.dispatchEvent(SessionUiEvents.surface({ kind: 'selectNew' }));
  };

  private toggleDrawer = (): void => {
    this.dispatchEvent(
      SessionUiEvents.surface({
        kind: 'drawer',
        open: !(this.surface?.drawerOpen ?? false),
      }),
    );
  };

  override render(): TemplateResult | typeof nothing {
    const { listing: view, surface, host } = this;
    if (!view || !surface || !host) return nothing;
    const selected = shownRun(surface);
    const run = selected === null ? null : (runViewOf(view, selected) ?? null);
    const editor = this.placement === 'editor';
    const desktop = this.placement === 'embedded';
    const layout = editor ? this.editorTasks : desktop ? undefined : 'drawer';
    const tasks = layout === 'dock' || surface.drawerOpen ? layout : undefined;
    const plan =
      !desktop && run && !run.program && run.identity.kind !== 'process'
        ? planOf(run)
        : null;
    const inline =
      !desktop && run && (plan || run.childIds.length)
        ? html`
            ${
              plan
                ? html`<plan-view
                    .plan=${plan}
                    .runId=${run.id}
                    .controls=${surface.runs}
                  ></plan-view>`
                : nothing
            }
            ${
              run.childIds.length
                ? html`<background-tasks-panel
                    .activity=${{ owner: run, view }}
                    .controls=${surface.runs.get(run.id)}
                    .selected=${selected}
                  ></background-tasks-panel>`
                : nothing
            }
          `
        : nothing;

    const shell = html`
      <div class=${classMap({ shell: true, 'is-docked': tasks === 'dock' })}>
        ${this.renderHeader(run, host, surface, view)}
        <div class="shell-body">
          ${
            editor || tasks
              ? html`<session-drawer
                  .project=${host.project.name}
                  .placement=${this.placement}
                  .layout=${tasks}
                  >${tasks ? this.renderTaskList(view, surface) : noChange}</session-drawer
                >`
              : nothing
          }
          <main class="reading">
            <div role="status" aria-live="polite">
              ${this.renderRequestError()}
            </div>
            ${
              run
                ? html`<run-conversation
                    .origin=${this.origins?.get(run.id)}
                    .snapshots=${this.snapshots}
                    .readJobResult=${desktop ? this.readJobResult : undefined}
                    .run=${run}
                    .requests=${requestsForRun(view.requests, run.id)}
                    .source=${runViewOf(view, run.forkedFrom?.id)}
                    .parent=${runViewOf(view, run.parentId)}
                    .surface=${surface}
                    .host=${host}
                    >${inline}</run-conversation
                  >`
                : this.renderEmptyState(view, surface, host)
            }
          </main>
          ${
            desktop && this.activityOpen && run
              ? html`<aside class="activity" aria-label="Activity">
                  <activity-summary
                    .snapshots=${this.snapshots}
                    .run=${run}
                    .controls=${surface.runs}
                    .close=${this.closeActivity}
                  ></activity-summary>
                </aside>`
              : nothing
          }
        </div>
      </div>
    `;
    return editor
      ? html`<wa-resize-observer @wa-resize=${this.resizeEditor}
          >${shell}</wa-resize-observer
        >`
      : shell;
  }

  private renderRequestError(): TemplateResult | typeof nothing {
    const error = this.surface?.requestError;
    if (!error) return nothing;
    return html`<wa-callout class="request-notice" variant="danger">
      ${waIcon(statusGlyph({ tone: 'danger' }), { slot: 'icon' })}
      <div class="request-notice-content">
        <div>${requestErrorText(error)}</div>
        ${renderIconActionButton({
          id: 'dismiss-request-notice',
          icon: ACTION_ICON.dismiss,
          label: 'Dismiss message',
          onClick: () => {
            this.dispatchEvent(
              SessionUiEvents.surface({ kind: 'dismissRequestError' }),
            );
          },
        })}
      </div>
    </wa-callout>`;
  }

  private renderHeader(
    run: RunView | null,
    host: HostSnapshot,
    surface: Surface,
    view: SessionListing,
  ): TemplateResult | typeof nothing {
    const embedded = this.placement === 'embedded';
    const origin = run && this.origins?.get(run.id);
    const sessions = renderIconActionButtonParts({
      id: 'shell-sessions',
      icon: ACTION_ICON.tasks,
      label: 'Tasks',
      className: 'sessions-button',
      slot: 'start',
      pressed: surface.drawerOpen,
      onClick: this.toggleDrawer,
    });
    const newTaskTitle = commandCatalogById['texra.showMainView'].title;
    const newTask = renderIconActionButtonParts({
      id: 'shell-new-task',
      icon: ACTION_ICON.add,
      label: newTaskTitle,
      slot: 'end',
      onClick: this.selectNew,
    });
    const settingsCommand = commandCatalogById['texra.showDashboard'];
    const settings = renderIconActionButtonParts({
      id: 'shell-settings',
      icon: ACTION_ICON.settings,
      label: settingsCommand.shortTitle ?? settingsCommand.title,
      slot: 'end',
      onClick: () =>
        this.dispatchEvent(SessionUiEvents.host({ kind: 'openSettings' })),
    });
    // New task and Settings end the row unless the host's chrome has
    // them. Docked wide, the dock's column + 1fr: the dock names the project.
    const start = embedded ? [] : [sessions];
    const end = embedded ? [] : [newTask, settings];
    return html`
      <header class="shell-header">
        <div class="header-dock">
          <span class="shell-title">${host.project.name}</span>
        </div>
        <div class="header-main">
          <slot name="header-start"></slot>
          ${
            origin
              ? renderLabeledActionButton({
                  id: 'open-conversation-origin',
                  icon: origin.icon,
                  text: origin.label,
                  kind: 'ghost',
                  label: `Open ${origin.description}`,
                  tooltip: `Open ${origin.description}. Desktop messages stay in TeXRA.`,
                  onClick: () => origin.open(),
                })
              : nothing
          }
          ${
            run
              ? html`<run-header
                    class="header-run"
                    .run=${run}
                    .view=${view}
                    .placement=${this.placement}
                    >${start.map((b) => b.button)}${end.map((b) => b.button)}</run-header
                  >${start.map((b) => b.tooltip)}${end.map((b) => b.tooltip)}`
              : html`${start.map((b) => [b.button, b.tooltip])}
                  <span class="shell-title header-main-title">New task</span>
                  <span class="spacer"></span>
                  ${end.map((b) => [b.button, b.tooltip])}
                  ${this.renderOverflow()}`
          }
          ${
            embedded && run
              ? renderLabeledActionButton({
                  id: 'shell-activity',
                  icon: ACTION_ICON.activity,
                  text: 'Activity',
                  tooltip: 'Outputs, agents, jobs, sources, and plan',
                  kind: 'ghost',
                  className: 'is-compact',
                  pressed: this.activityOpen,
                  onClick: () => {
                    this.activityOpen = !this.activityOpen;
                  },
                })
              : nothing
          }
          <slot name="header-end"></slot>
        </div>
      </header>
    `;
  }

  /** The New-task state's menu: the window items alone. */
  private renderOverflow(): TemplateResult | typeof nothing {
    if (this.placement === 'embedded') return nothing;
    return renderActionMenu({
      trigger: { id: 'shell-more', icon: ACTION_ICON.more, label: 'More' },
      items: [windowAction(this.placement, this)],
    });
  }

  /** The editor keeps one list in place across resizes. Until first
   * shown, noChange leaves it empty. While hidden, it keeps its scroll
   * position without following changes to the task list. */
  private renderTaskList(
    view: SessionListing,
    surface: Surface,
  ): TemplateResult {
    return html`
      <div class="task-filter">
        ${renderFilterField({
          label: 'Filter tasks',
          placeholder: 'Filter tasks',
          value: surface.search,
          onInput: (value) =>
            this.dispatchEvent(
              SessionUiEvents.surface({ kind: 'search', value }),
            ),
        })}
      </div>
      <run-tabs
        sections
        .view=${view}
        .runs=${surface.runs}
        .selected=${shownRun(surface)}
        .search=${surface.search}
      ></run-tabs>
    `;
  }

  /** The hero slot holds one card: the project starter while the folder
   *  has no LaTeX files, else the prompt. Until the onboarding funnel is
   *  done the welcome page replaces the whole state (see below). */
  private renderHero(host: HostSnapshot): TemplateResult {
    return html`<new-task-hero
        .projectName=${this.surface?.projectName || host.project.name}
        .otherProjects=${this.otherProjects}
      ></new-task-hero>
      ${host.banners.gettingStarted ? html`<project-starter></project-starter>` : nothing}`;
  }

  /** The hero while the form is open on an agent's proposal: whose launch
   *  it is, and the way back to the run that asked. */
  private renderEditingHero(
    view: SessionListing,
    surface: Surface,
  ): TemplateResult | null {
    const edited = editedProposal(surface, view);
    if (edited === null) return null;
    const { data, run } = edited;
    const asking = run?.label ?? 'An agent';
    const askingSubject =
      asking === 'assistant' ? 'The assistant' : Str.capitalize(asking);
    return html`<section class="hero" aria-labelledby="shell-hero-title">
      <div class="hero-mark" aria-hidden="true">${waIcon('pencil')}</div>
      <h1 id="shell-hero-title">Check ${data.label} before it runs</h1>
      <p>
        ${askingSubject} asked to run ${data.label}. Change what you need, then
        approve to start it with your changes.
      </p>
      <div class="hero-actions">
        ${renderLabeledActionButton({
          id: 'editingBackButton',
          icon: 'reply',
          text: `Back to ${asking}`,
          onClick: () =>
            this.dispatchEvent(
              SessionUiEvents.surface({ kind: 'select', runId: edited.runId }),
            ),
        })}
      </div>
    </section>`;
  }

  private renderEmptyState(
    view: SessionListing,
    surface: Surface,
    host: HostSnapshot,
  ): TemplateResult {
    if (host.onboarding !== 'done') {
      // A first run starts from what is set up, not from an empty prompt:
      // the welcome page replaces the whole New-task state until the user
      // starts or skips setup.
      return html`
        <div class="empty">
          <welcome-page .host=${host}></welcome-page>
        </div>
      `;
    }
    const { launch } = surface;
    // Only a program reads Input and Context, and the form starts none
    // itself: the file section shows while the form is open on a program's
    // proposal. A chat attaches through the composer alone.
    const edited = editedProposal(surface, view);
    const documentPass = edited?.data.task === true;
    const selectedFiles = DocumentFileTypeSchema.literals.flatMap(
      (type) => launch[LAUNCH_FILE_LISTS[type]],
    );
    const { rollup } = view;
    // An embedded shell's host lists the running tasks itself.
    const activeNow =
      this.placement !== 'embedded' && rollup.running + rollup.waiting > 0;
    return html`
      <div class="empty">
        <div class="hero-wrap">
          ${this.renderEditingHero(view, surface) ?? this.renderHero(host)}
          ${
            documentPass
              ? html`<wa-details class="context" open>
                  <span slot="summary" class="context-summary"
                    >${waIcon('file')} Documents and attachments
                    <span class="context-files"
                      >${
                        selectedFiles.length === 0
                          ? 'Add files'
                          : selectedFiles.map(getBasename).join(', ')
                      }</span
                    ></span
                  >
                  <div class="context-body">
                    ${repeat(
                      DocumentFileTypeSchema.literals,
                      (type) => type,
                      (type) => html`
                        <file-select-group
                          .type=${type}
                          .files=${launch[LAUNCH_FILE_LISTS[type]]}
                        ></file-select-group>
                      `,
                    )}
                  </div>
                </wa-details>`
              : nothing
          }
        </div>
        ${
          activeNow
            ? html`<section class="active-now" aria-label="Active now">
                <div class="active-label">Active now</div>
                <run-tabs
                  activeOnly
                  topLevelOnly
                  .view=${view}
                  .runs=${surface.runs}
                  .search=${surface.search}
                ></run-tabs>
              </section>`
            : nothing
        }
        <div class="launch-banners">
          <session-banners .banners=${host.banners}></session-banners>
        </div>
        <launch-attachments .files=${documentPass ? [] : launch.mediaFiles}
          ><session-composer
            class="launch-composer"
            .surface=${surface}
            .host=${host}
          ></session-composer
        ></launch-attachments>
      </div>
    `;
  }
}
