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

import type { SessionListing } from '@texra-ai/worldline/schemas';
import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import {
  projectName,
  type ProjectDisplay,
} from '@texra/shared/session/hostSnapshot';
import { shownRun, type Surface } from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import type { IconName } from '@ui/wa/iconNames';
import { runStatusLook } from '@ui/copy/runStatus';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { renderActionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';
import { inlineRenameField } from '@ui/wa/inlineRename';
import '@ui/progress/components/PlanUsageMeters';
import {
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandEntry,
  desktopCommandIcon,
} from '../shared/desktopCommandSurface';
import type { Shell } from './shell';

/** One open project as the rail lists it: how its host names it, its session,
 *  its surface. */
export interface RailProject {
  readonly display: ProjectDisplay;
  readonly view: SessionListing;
  readonly surface: Surface;
}

interface ShellSidebarModel {
  readonly renamingProjectKey?: string;
  /** Every open project, in `shell.open` order. */
  readonly projects: readonly RailProject[];
  /** Folders of recently closed projects, the most recent first: offered
   *  under "Open a project" while no project is open. */
  readonly recent: readonly string[];
  readonly shell: Shell;
  /** The command palette action's canonical name, from the command catalog,
   *  with its shortcut, for the tooltip. */
  readonly commandsTitle: string;
}

/** The recent projects the empty rail offers; File › Open Recent has all. */
const RECENT_PROJECTS_SHOWN = 5;
const OPEN_FOLDER_TITLE = desktopCommandEntry(
  DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
).title;

/** What a project's menu runs on it; renaming is the rail's own field. */
export type ProjectAction = 'new-task' | 'close';

interface ShellSidebarCallbacks {
  onNewTask(): void;
  onCoordinator(): void;
  onOpenCommands(): void;
  onOpenFolder(): void;
  onOpenRecent(root: string): void;
  onSelectProject(key: string): void;
  onProjectAction(key: string, action: ProjectAction): void;
  /** Show or hide a project's tasks. */
  onToggleProject(key: string): void;
  /** Open, submit and close a project's inline rename field. */
  onStartRename(key: string): void;
  onRenameProject(key: string, name: string): void;
  onCloseRename(): void;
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
    className: 'shell-sidebar-action is-row',
    onClick: options.onClick,
  } as const;
  return options.hint
    ? renderLabeledActionButton({ ...button, ...options.hint })
    : renderLabeledActionButton(button);
}

/** The project row's own button: the menu and the rename field beside it
 *  answer neither a double-click nor F2. */
function onProjectRow(event: Event): boolean {
  return (
    event.target instanceof Element &&
    event.target.closest('wa-button.shell-project-row') !== null
  );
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
  const waiting = runStatusLook('waitingOnUser');
  const named = hidesRequest
    ? `${label} (${waiting.word.toLowerCase()})`
    : label;
  return html`<span class="shell-status-button">
    ${button(named)}
    ${
      hidesRequest
        ? html`<span
            class="status-indicator shell-hidden-approval-badge tone-${waiting.tone}"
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
  const { key, name, root } = project.display;
  // Initials distinguish folders even when several share a suffix like "Lean".
  const words =
    name.replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').match(/[\p{L}\p{N}]+/gu) ?? [];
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
  const menuItems: readonly ActionMenuItem[] = [
    {
      icon: ACTION_ICON.add,
      label: 'New task',
      activate: () => callbacks.onProjectAction(key, 'new-task'),
    },
    {
      icon: ACTION_ICON.rename,
      label: 'Rename project…',
      focusesOwn: true,
      activate: () => callbacks.onStartRename(key),
    },
    {
      icon: ACTION_ICON.dismiss,
      label: 'Close project',
      activate: () => callbacks.onProjectAction(key, 'close'),
    },
  ];
  return html`
    <div
      class="shell-project-item ${active ? 'is-active' : ''}"
      @dblclick=${(event: MouseEvent) => {
        if (onProjectRow(event)) callbacks.onStartRename(key);
      }}
      @keydown=${(event: KeyboardEvent) => {
        if (event.key !== 'F2' || !onProjectRow(event)) return;
        event.preventDefault();
        callbacks.onStartRename(key);
      }}
    >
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
      ${
        model.renamingProjectKey === key
          ? inlineRenameField({
              value: name,
              label: 'Project display name',
              className: 'shell-project-row shell-project-rename',
              maxLength: 80,
              onRename: (value) => callbacks.onRenameProject(key, value),
              onClose: callbacks.onCloseRename,
            })
          : renderLabeledActionButton({
              id: `${idBase}-row`,
              kind: 'ghost',
              className: 'shell-project-row is-row is-row-content',
              // prettier-ignore
              text: html`<span class="shell-project-name truncate">${name}</span>`,
              tooltip: root,
              current: active,
              onClick: () => callbacks.onSelectProject(key),
            })
      }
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
              projectRail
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
  const { projects } = model;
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
                className: 'shell-sidebar-action is-row',
                onClick: callbacks.onNewTask,
              })
            : nothing
        }
      </nav>
      <div class="shell-sidebar-scroll">
        <section
          class="shell-sidebar-section shell-project-section"
          aria-label="Open projects"
        >
          <div class="shell-sidebar-section-heading">
            <span class="overline">Projects</span>
            ${waiting ? html`<span class="shell-waiting">${waiting} waiting</span>` : nothing}
            ${renderIconActionButton({
              id: 'shellProjectAdd',
              icon: ACTION_ICON.add,
              label: OPEN_FOLDER_TITLE,
              className: 'shell-project-add',
              onClick: callbacks.onOpenFolder,
            })}
          </div>
          ${
            projects.some(({ display }) => display.coordinator)
              ? nothing
              : sidebarAction({
                  icon: 'comments',
                  label: 'Coordinator',
                  hint: {
                    id: 'shellCoordinator',
                    tooltip: 'Open the Coordinator project',
                  },
                  onClick: callbacks.onCoordinator,
                })
          }
          ${
            projects.length === 0
              ? html`${sidebarAction({
                  icon: desktopCommandIcon(
                    DESKTOP_LOCAL_COMMANDS.OPEN_WORKSPACE_FOLDER,
                  ),
                  label: 'Open a project',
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
                  projects,
                  (project) => project.display.key,
                  (project) => projectSection(project, model, callbacks),
                )
          }
        </section>
      </div>
      <footer class="shell-sidebar-footer">
        ${renderIconActionButton({
          id: 'shellSettings',
          icon: ACTION_ICON.settings,
          label: 'Settings',
          onClick: callbacks.onOpenSettings,
        })}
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
