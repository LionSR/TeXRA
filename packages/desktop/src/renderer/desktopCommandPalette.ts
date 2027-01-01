// The command palette: a searchable list of commands and tasks in a dialog.

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/dialog/dialog.js';
import { html, nothing, render } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import WaInput from '@awesome.me/webawesome/dist/components/input/input.js';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import type { IconName } from '@ui/wa/iconNames';
import { renderEmptyMessage } from '@ui/wa/emptyState';
import { handleFilterListKey } from '@ui/wa/keyActivation';
import { matchesQuery } from '@ui/wa/listInteraction';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { formatDesktopAccelerator } from '../shared/accelerators';
import type { OsPlatform } from '@texra/shared/osPlatform';
import {
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandIcon,
  dispatchDesktopCommand,
  paletteEntries,
  type DesktopCommandActions,
} from '../shared/desktopCommandSurface';
import type { RailProject } from './desktopShell';

// A command shows its shortcut, a past task where it is and how long ago it
// ran. Both are searchable, as is the day a task is listed under.
interface CommandPaletteEntry {
  /** Unique among the rows shown together. */
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly shortcut?: string;
  readonly detail?: string;
  readonly category: string;
  run(): void;
}

/** One list the palette shows: its rows and the words around them. */
interface CommandPaletteList {
  /** Shown before anything is typed. */
  readonly entries: readonly CommandPaletteEntry[];
  /** What a search covers instead, in the order its matches are listed. */
  readonly searched?: readonly CommandPaletteEntry[];
  readonly searchLabel: string;
  /** Shown when the list has no rows at all, before any filtering. */
  readonly emptyLabel: string;
  readonly noMatchLabel: string;
}

/** Tasks above the commands before anything is typed. */
const RECENT_TASKS = 5;
/** Rows drawn at once, so the list opens and answers each key quickly after
 *  years of tasks. A search covers them all, and the list says how many more
 *  match. */
const SHOWN_ROWS = 60;

const NO_LIST: CommandPaletteList = {
  entries: [],
  searchLabel: 'Search tasks and commands',
  emptyLabel: 'No matching tasks or commands',
  noMatchLabel: 'No matching tasks or commands',
};

// The combobox's ARIA lives on the wa-input host: its IDREFs cannot cross the
// shadow boundary to the light-DOM listbox.
const COMMAND_PALETTE_LIST_ID = 'desktop-command-palette-list';

/** A row's DOM id, by its place: its own id may be a folder path. */
const commandPaletteOptionId = (index: number) =>
  `desktop-command-palette-option-${index}`;

export function createDesktopCommandPalette({
  actions,
  tasks,
  platform,
}: {
  actions: DesktopCommandActions;
  /** The tasks of every open project, or Bot's alone: those waiting for the
   *  person, those at work, then the newest. */
  tasks(only?: 'bot'): readonly CommandPaletteEntry[];
  platform: OsPlatform;
}) {
  const commandList = (): CommandPaletteList => {
    const history = tasks();
    const commands = paletteEntries(platform).map(
      ({ id, label, icon, accelerator, category }) => ({
        id,
        label,
        icon,
        shortcut: formatDesktopAccelerator(accelerator, platform),
        category,
        run: () => dispatchDesktopCommand(id, actions),
      }),
    );
    return {
      ...NO_LIST,
      entries: [
        ...history
          .slice(0, RECENT_TASKS)
          .map((task) => ({ ...task, category: 'Recent tasks' })),
        ...commands,
      ],
      // A command's name is typed to run it, so Enter still reaches it first.
      searched: [...commands, ...history],
    };
  };

  // Each change to these is followed by renderTemplate().
  let list = NO_LIST;
  let visibleEntries: CommandPaletteEntry[] = [];
  let hiddenCount = 0;
  let activeIndex = -1;
  let query = '';

  const dialog = document.createElement('wa-dialog');
  dialog.classList.add('desktop-command-palette');
  dialog.withoutHeader = true;
  dialog.lightDismiss = true;
  dialog.setAttribute('aria-label', 'Command palette');

  /** Runs a row, then closes the palette unless the row put another list
   *  in it, as Switch Project does. */
  const runEntry = (entry: CommandPaletteEntry | undefined): void => {
    if (!entry) return;
    const shown = list;
    entry.run();
    if (list === shown) dialog.open = false;
  };

  const applyQuery = (nextQuery: string): void => {
    query = nextQuery;
    const searched = query.trim() ? list.searched : undefined;
    // The visible words, and an exact command or task id.
    const matches = (searched ?? list.entries).filter((entry) =>
      matchesQuery(
        `${entry.label} ${entry.category} ${entry.shortcut ?? entry.detail ?? ''} ${entry.id}`,
        query,
      ),
    );
    visibleEntries = matches.slice(0, SHOWN_ROWS);
    hiddenCount = matches.length - visibleEntries.length;
    activeIndex = visibleEntries.length > 0 ? 0 : -1;
    renderTemplate();
  };

  const handleFilterKeydown = (event: KeyboardEvent): void =>
    handleFilterListKey(event, {
      active: activeIndex,
      count: visibleEntries.length,
      commit: () => runEntry(visibleEntries[activeIndex]),
      moveTo: (index) => {
        activeIndex = index;
        renderTemplate();
        dialog
          .querySelectorAll('.desktop-command-palette-item')
          .item(index)
          ?.scrollIntoView({ block: 'nearest' });
      },
    });

  const renderTemplate = (): void => {
    const groups = [
      ...Map.groupBy(visibleEntries.entries(), ([, entry]) => entry.category),
    ];
    render(
      html`
        <div class="desktop-command-palette-search">
          ${waIcon(ACTION_ICON.search, {
            className: 'desktop-command-palette-search-icon',
          })}
          <wa-input
            class="desktop-command-palette-input input-plain"
            type="search"
            autofocus
            autocomplete="off"
            spellcheck="false"
            placeholder=${list.searchLabel}
            aria-label=${list.searchLabel}
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls=${COMMAND_PALETTE_LIST_ID}
            aria-activedescendant=${
              visibleEntries[activeIndex]
                ? commandPaletteOptionId(activeIndex)
                : nothing
            }
            .value=${query}
            @input=${(event: Event) =>
              applyQuery(
                event.target instanceof WaInput
                  ? (event.target.value ?? '')
                  : '',
              )}
            @keydown=${handleFilterKeydown}
          ></wa-input>
        </div>
        <div
          class="desktop-command-palette-list"
          id=${COMMAND_PALETTE_LIST_ID}
          role="listbox"
          aria-label="Commands"
        >
          ${
            visibleEntries.length === 0
              ? renderEmptyMessage(
                  list.entries.length === 0
                    ? list.emptyLabel
                    : list.noMatchLabel,
                )
              : nothing
          }
          ${groups.map(([category, categoryEntries]) => {
            const headingId = `command-group-${category
              .toLowerCase()
              .replaceAll(/[^a-z0-9]+/g, '-')}`;
            return html`
              <section
                class="desktop-command-palette-group"
                aria-labelledby=${headingId}
              >
                <h2
                  id=${headingId}
                  class="desktop-command-palette-group-label overline"
                >
                  ${category}
                </h2>
                ${repeat(
                  categoryEntries,
                  ([, entry]) => entry.id,
                  ([index, entry]) => html`
                    <wa-button
                      class="desktop-command-palette-item"
                      id=${commandPaletteOptionId(index)}
                      type="button"
                      appearance="plain"
                      size="s"
                      role="option"
                      data-command-id=${entry.id}
                      aria-selected=${index === activeIndex ? 'true' : 'false'}
                      tabindex="-1"
                      @mouseenter=${() => {
                        activeIndex = index;
                        renderTemplate();
                      }}
                      @click=${() => runEntry(entry)}
                    >
                      <span class="desktop-command-palette-main">
                        <span class="desktop-command-palette-item-icon">
                          ${waIcon(entry.icon)}
                        </span>
                        <span class="desktop-command-palette-label truncate">
                          ${entry.label}
                        </span>
                      </span>
                      ${
                        entry.shortcut
                          ? html`<kbd
                              slot="end"
                              class="desktop-command-palette-meta truncate"
                              >${entry.shortcut}</kbd
                            >`
                          : entry.detail
                            ? html`<span
                                slot="end"
                                class="desktop-command-palette-meta truncate"
                                >${entry.detail}</span
                              >`
                            : nothing
                      }
                    </wa-button>
                  `,
                )}
              </section>
            `;
          })}
          ${
            hiddenCount > 0
              ? renderEmptyMessage(`${hiddenCount} more. Type to narrow them.`)
              : nothing
          }
        </div>
      `,
      dialog,
    );
  };

  const show = (next: CommandPaletteList): void => {
    list = next;
    applyQuery('');
    if (dialog.open)
      dialog.querySelector<WaInput>('.desktop-command-palette-input')?.focus();
    else dialog.open = true;
  };

  renderTemplate();
  return {
    element: dialog,
    open(): void {
      if (!dialog.open) show(commandList());
    },
    /** Lists `projects` in place of the commands; choosing one runs `select`.
     *  Opens the palette when it is closed. */
    showProjects: (
      projects: readonly RailProject[],
      select: (key: string) => void,
    ): void =>
      show({
        entries: projects.map(({ display, surface: { session: key } }) => ({
          id: key,
          label: display.name,
          icon: desktopCommandIcon(DESKTOP_LOCAL_COMMANDS.SWITCH_PROJECT),
          category: 'Open projects',
          run: () => select(key),
        })),
        searchLabel: 'Search open projects',
        emptyLabel: 'No other project is open',
        noMatchLabel: 'No matching projects',
      }),
    showBotHistory: (): void =>
      show({
        entries: tasks('bot'),
        searchLabel: 'Search Bot history',
        emptyLabel: 'No conversations yet',
        noMatchLabel: 'No matching conversations',
      }),
  };
}
