// Templates for the conversation-first desktop chrome.
//
// These templates intentionally contain no state. The renderer owns resource
// lifecycles and passes callbacks here, while desktopShellState.ts owns the pure
// reducer. Keeping the markup separate makes main.ts a composition module
// instead of a second UI component.

import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/divider/divider.js';
import { html, nothing, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';

import type { RunId, SessionListing } from '@texra-ai/worldline/schemas';
import type { ConversationOrigin } from '@ui/progress/sessionSurfaces';
import type { PlanUsage } from '@texra-ai/worldline/schemas';
import {
  projectName,
  type ProjectDisplay,
} from '@texra/shared/session/hostSnapshot';
import { shownRun, type Surface } from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import type { IconName } from '@ui/wa/iconNames';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { WAITING_ON_USER } from '@ui/copy/runStatus';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { renderActionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';
import '@ui/progress/components/PlanUsageMeters';
import {
  BOT_ICON,
  BOT_NAME,
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandEntry,
  desktopCommandIcon,
} from '../shared/desktopCommandSurface';
import type { Shell } from './shell';
import { desktopUpdateText } from './desktopUpdate';
import type { DesktopUpdate } from '../shared/desktopShellMessages';

/** One open project as the rail lists it: how its host names it, its session
 *  and its surface, whose `session` is the project's key. */
export interface RailProject {
  readonly display: ProjectDisplay;
  readonly view: SessionListing;
  readonly surface: Surface;
  readonly origins?: ReadonlyMap<RunId, ConversationOrigin>;
}

interface ShellSidebarModel {
  /** Every open project, in `shell.open` order. */
  readonly projects: readonly RailProject[];
  /** Folders of recently closed projects, the most recent first: offered
   *  under the open-folder command while no project is open. */
  readonly recent: readonly string[];
  readonly shell: Shell;
  /** The command palette action's canonical name, from the command catalog,
   *  with its shortcut, for the tooltip. */
  readonly commandsTitle: string;
  readonly update?: (DesktopUpdate & { onClick(): void }) | null;
}

/** The recent projects the empty rail offers; File › Open Recent has all. */
const RECENT_PROJECTS_SHOWN = 5;
const OPEN_FOLDER_TITLE = desktopCommandEntry(
  DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
).title;
const SETTINGS_COMMAND = 'texra.showDashboard';
const settingsEntry = desktopCommandEntry(SETTINGS_COMMAND);
const SETTINGS_TITLE = settingsEntry.shortTitle ?? settingsEntry.title;

/** What a project's menu runs on it. */
export type ProjectAction = 'new-task' | 'close';

interface ShellSidebarCallbacks {
  onNewTask(): void;
  onBot(): void;
  onBotHistory(): void;
  /** Show the next task waiting for the person, in any project. */
  onNextRequest(): void;
  onOpenCommands(): void;
  onOpenFolder(): void;
  onOpenRecent(root: string): void;
  onSelectProject(key: string): void;
  onProjectAction(key: string, action: ProjectAction): void;
  /** Show or hide a project's tasks. */
  onToggleProject(key: string): void;
  onOpenSettings(): void;
}

function sidebarAction(options: {
  icon: IconName;
  label: string;
  /** A hint in other words than the label, and the id it anchors to. */
  hint?: { readonly id: string; readonly tooltip: string };
  onClick: () => void;
}): TemplateResult {
  const button = {
    icon: options.icon,
    text: options.label,
    kind: 'ghost',
    className: 'is-row',
    onClick: options.onClick,
  } as const;
  return options.hint
    ? renderLabeledActionButton({ ...button, ...options.hint })
    : renderLabeledActionButton(button);
}

/**
 * The button that shows a closed part of the rail. While that part holds a
 * request for the person (`hidesRequest`), the button's name says so and it
 * wears the waiting badge, so a held call is never behind a closed row.
 */
export function revealButton(
  label: string,
  hidesRequest: boolean,
  button: (label: string) => TemplateResult,
): TemplateResult {
  const named = hidesRequest
    ? `${label} (${WAITING_ON_USER.word.toLowerCase()})`
    : label;
  return html`<span class="shell-status-button">
    ${button(named)}
    ${
      hidesRequest
        ? html`<span
            class="status-indicator shell-hidden-question-badge tone-${WAITING_ON_USER.tone}"
            aria-hidden="true"
          ></span>`
        : nothing
    }
  </span>`;
}

/** One project and its task tree. */
function projectSection(
  project: RailProject,
  model: ShellSidebarModel,
  callbacks: ShellSidebarCallbacks,
): TemplateResult {
  const { name, root } = project.display;
  const key = project.surface.session;
  // Initials distinguish folders even when several share a suffix like "Lean".
  // Composed, and with marks kept in their word: a decomposed accent or a
  // Thai or Devanagari vowel sign is part of a letter, not a word break.
  const words =
    name
      .normalize('NFC')
      .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const first = Array.from(words[0] ?? name);
  const initials = (
    words.length > 1
      ? [first[0], Array.from(words[1] ?? '')[0]]
      : first.slice(0, 2)
  )
    .join('')
    .toUpperCase();
  let hue = 0;
  for (const letter of name) hue = (31 * hue + letter.charCodeAt(0)) % 360;
  const active = key === model.shell.active;
  // Tooltip anchors: the key is a path, so it is encoded into the DOM id.
  const idBase = `shell-project-${encodeURIComponent(key)}`;
  const collapsed = model.shell.collapsed.includes(key);
  const hasTasks = project.view.order.length > 0;
  const { running } = project.view.rollup;
  const menuItems: readonly ActionMenuItem[] = [
    {
      icon: ACTION_ICON.add,
      label: 'New task',
      activate: () => callbacks.onProjectAction(key, 'new-task'),
    },
    {
      icon: ACTION_ICON.dismiss,
      label: 'Close project',
      activate: () => callbacks.onProjectAction(key, 'close'),
    },
  ];
  return html`
    <div class="shell-project-item">
      ${revealButton(
        collapsed ? `Show ${name}'s tasks` : `Hide ${name}'s tasks`,
        collapsed && project.view.requests.length > 0,
        (label) =>
          html`<span
              class="shell-project-mark"
              aria-hidden="true"
              style=${`--project-hue:${hue}`}
              >${initials}</span
            >${renderIconActionButton({
              id: `${idBase}-toggle`,
              expanded: !collapsed,
              label,
              className: 'shell-project-toggle',
              onClick: () => callbacks.onToggleProject(key),
            })}`,
      )}
      ${renderLabeledActionButton({
        id: `${idBase}-row`,
        kind: 'ghost',
        className: 'shell-project-row is-row is-row-content',
        // prettier-ignore
        text: html`<span class="shell-project-label"
          ><span class="shell-project-name truncate">${name}</span>${
            collapsed && running
              ? html`<span class="shell-project-running"
                  >${running} running</span
                >`
              : nothing
          }</span
        >`,
        tooltip: root,
        current: active,
        onClick: () => callbacks.onSelectProject(key),
      })}
      ${renderActionMenu({
        trigger: {
          id: `${idBase}-menu`,
          icon: ACTION_ICON.more,
          label: `Actions for ${name}`,
        },
        items: menuItems,
        className: 'shell-project-menu',
      })}
    </div>
    ${
      hasTasks && !collapsed
        ? html`<div
            class="shell-sidebar-sessions shell-project-runs ${
              active ? 'is-active' : ''
            }"
            data-session=${key}
          >
            <run-tabs
              .view=${project.view}
              .runs=${project.surface.runs}
              .selected=${shownRun(project.surface)}
              .search=${project.surface.search}
              list="rail"
            ></run-tabs>
          </div>`
        : nothing
    }
  `;
}

export function shellSidebarTemplate(
  model: ShellSidebarModel,
  callbacks: ShellSidebarCallbacks,
): TemplateResult {
  const { projects, update } = model;
  const updateText = update && desktopUpdateText(update);
  const bot = projects.find(({ display }) => display.bot);
  const folders = projects.filter(({ display }) => !display.bot);
  // Bot's requests count too, as they do on the dock badge.
  const waiting = projects.reduce(
    (sum, project) => sum + project.view.requests.length,
    0,
  );
  return html`
    <aside class="shell-sidebar" aria-label="Projects and tasks">
      <nav class="shell-sidebar-primary" aria-label="Quick actions">
        ${renderLabeledActionButton({
          id: 'shellCommands',
          icon: ACTION_ICON.search,
          text: 'Search',
          tooltip: model.commandsTitle,
          kind: 'ghost',
          className: 'shell-sidebar-search is-row',
          onClick: callbacks.onOpenCommands,
        })}
        ${
          projects.length
            ? renderLabeledActionButton({
                id: 'shellNewTask',
                icon: desktopCommandIcon('texra.showMainView'),
                text: desktopCommandEntry('texra.showMainView').title,
                kind: 'ghost',
                className: 'is-row',
                onClick: callbacks.onNewTask,
              })
            : nothing
        }
        ${
          bot
            ? html` <div class="shell-project-item shell-bot">
                <span class="shell-status-button"
                  ><span
                    class="shell-project-mark"
                    aria-hidden="true"
                    style="--project-hue: 12"
                    >${waIcon('robot')}</span
                  ></span
                >
                ${renderLabeledActionButton({
                  id: 'shellBot',
                  kind: 'ghost',
                  className: 'shell-project-row is-row is-row-content',
                  text: html`<span class="shell-project-name truncate"
                    >${BOT_NAME}</span
                  >`,
                  tooltip: 'Continue your conversation with Bot',
                  current: model.shell.active === bot.surface.session,
                  onClick: callbacks.onBot,
                })}
                ${revealButton(
                  'Bot history',
                  bot.view.requests.length > 0,
                  (label) =>
                    renderIconActionButton({
                      id: 'bot-history',
                      icon: 'clock-rotate-left',
                      label,
                      onClick: callbacks.onBotHistory,
                    }),
                )}
                ${renderActionMenu({
                  trigger: {
                    id: 'bot-menu',
                    icon: ACTION_ICON.more,
                    label: 'Actions for Bot',
                  },
                  items: [
                    {
                      icon: ACTION_ICON.dismiss,
                      label: 'Close Bot',
                      activate: () =>
                        callbacks.onProjectAction(bot.surface.session, 'close'),
                    },
                  ],
                  className: 'shell-project-menu',
                })}
              </div>`
            : sidebarAction({
                icon: BOT_ICON,
                label: BOT_NAME,
                hint: { id: 'shellBot', tooltip: 'Open Bot' },
                onClick: callbacks.onBot,
              })
        }
      </nav>
      <div class="shell-sidebar-scroll">
        <section class="shell-sidebar-section" aria-label="Open projects">
          <div class="shell-sidebar-section-heading">
            <span class="overline">Projects</span>
            ${
              waiting
                ? renderLabeledActionButton({
                    id: 'shellWaiting',
                    text: `${waiting} waiting`,
                    tooltip: 'Show the next task waiting for input',
                    kind: 'ghost',
                    className: 'shell-waiting is-compact',
                    onClick: callbacks.onNextRequest,
                  })
                : nothing
            }
            ${renderIconActionButton({
              id: 'shellProjectAdd',
              icon: ACTION_ICON.add,
              label: OPEN_FOLDER_TITLE,
              onClick: callbacks.onOpenFolder,
            })}
          </div>
          ${
            folders.length === 0
              ? html`${sidebarAction({
                  icon: desktopCommandIcon(
                    DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
                  ),
                  label: OPEN_FOLDER_TITLE,
                  onClick: callbacks.onOpenFolder,
                })}
                ${model.recent.slice(0, RECENT_PROJECTS_SHOWN).map((root) =>
                  sidebarAction({
                    icon: 'clock-rotate-left',
                    label: projectName(root),
                    hint: {
                      id: `shell-recent-${encodeURIComponent(root)}`,
                      tooltip: `Reopen ${root}`,
                    },
                    onClick: () => callbacks.onOpenRecent(root),
                  }),
                )}`
              : repeat(
                  folders,
                  (project) => project.surface.session,
                  (project) => projectSection(project, model, callbacks),
                )
          }
        </section>
      </div>
      <footer class="shell-sidebar-footer">
        ${renderIconActionButton({
          id: 'shellSettings',
          icon: desktopCommandIcon(SETTINGS_COMMAND),
          label: SETTINGS_TITLE,
          onClick: callbacks.onOpenSettings,
        })}
        <span role="status">
          ${
            update && updateText
              ? renderLabeledActionButton({
                  id: 'shellUpdate',
                  kind: 'ghost',
                  className: 'is-compact',
                  icon:
                    update.state === 'failed'
                      ? ACTION_ICON.retry
                      : desktopCommandIcon(
                          DESKTOP_LOCAL_COMMANDS.CHECK_FOR_UPDATES,
                        ),
                  text: updateText.label,
                  tooltip: updateText.help,
                  disabled: update.state === 'downloading',
                  onClick: update.onClick,
                })
              : nothing
          }
        </span>
      </footer>
    </aside>
  `;
}

/**
 * The window's status bar: the subscription meters of the shown project,
 * and nothing where no plan states a quota. `data-session` names that
 * project, so a request the meters send (a refresh, the settings page) goes
 * to its session.
 */
export function shellStatusBarTemplate(model: {
  readonly active: string;
  readonly planUsage: readonly PlanUsage[];
}): TemplateResult | typeof nothing {
  if (model.planUsage.length === 0) return nothing;
  return html`
    <footer
      class="shell-statusbar"
      aria-label="Status"
      data-session=${model.active}
    >
      <plan-usage-meters .usage=${model.planUsage}></plan-usage-meters>
    </footer>
  `;
}
