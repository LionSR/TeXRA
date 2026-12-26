// Third-party imports
import '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import type WaCheckbox from '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import { Array as Arr, Struct } from 'effect';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { repeat } from 'lit/directives/repeat.js';

// Local imports
import { formatResultCount, joinFacts } from '@texra-ai/worldline/schemas';
import type {
  FoundProject,
  HistorySource,
  HostSnapshot,
} from '@texra/shared/session/hostSnapshot';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { ageOf, formatRelativeTime } from '@ui/copy/format';
import { makerIcon } from '@ui/copy/makerIcons';
import { HISTORY_SOURCE_NAMES } from '@ui/copy/onboarding';
import { TexraSignalElement } from '@ui/litBase';
import { TickerController } from '@ui/litControllers/TickerController';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { renderToneLine, statusMarkStyles } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { renderRow, welcomeBandStyles } from './welcomeBands';

/** The agents a folder was found through, by their marks. */
const sourceMarks = (sources: readonly HistorySource[]): TemplateResult =>
  html`<span class="sources"
    >${sources.map((source) => {
      const name = HISTORY_SOURCE_NAMES[source];
      return waIcon(makerIcon(source) ?? 'robot', { label: name, title: name });
    })}</span
  >`;

/** Finds the folders other agents worked in and opens the checked ones: in
 *  the welcome page's Projects band and in desktop project settings. */
@customElement('project-finder')
export class ProjectFinder extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    welcomeBandStyles,
    statusMarkStyles,
    css`
      :host {
        display: block;
      }
      .projects {
        max-height: 20rem;
        margin: 0;
        padding: 0;
        overflow-y: auto;
        list-style: none;
      }

      .project {
        border-top: var(--border-thin) solid var(--color-border);
        padding-block: var(--wa-space-s);
      }

      .project wa-checkbox {
        display: flex;
      }

      .project wa-checkbox::part(label) {
        display: grid;
        flex: 1;
        min-width: 0;
        grid-template-columns: minmax(0, 1fr) fit-content(55%);
        align-items: baseline;
        gap: var(--wa-space-3xs) var(--wa-space-s);
      }

      .project-name {
        font-weight: var(--font-weight-medium);
        ${truncateDeclarations}
      }

      .project-path {
        grid-column: 1 / -1;
        font-family: var(--wa-font-family-mono);
        ${captionDeclarations}
        overflow-wrap: anywhere;
      }

      .project-facts {
        ${captionDeclarations}
        text-align: end;
        font-variant-numeric: tabular-nums;
      }

      .row-end {
        gap: var(--wa-space-xs);
      }
      .sources {
        display: inline-flex;
        gap: var(--wa-space-2xs);
        vertical-align: middle;
      }
      .row {
        flex-wrap: wrap;
      }
    `,
  ];
  @property({ attribute: false }) read!: () =>
    | HostSnapshot['foundProjects']
    | undefined;
  /** The found folders checked, by path. Unset until the user changes it:
   *  the suggested ones are then checked, or all when none is. */
  @state() private picked: ReadonlySet<string> | undefined;
  /** The list's ages move on while it stays open. */
  private readonly ticker = new TickerController(this, 30_000);

  private scan(): void {
    this.dispatchEvent(
      SessionUiEvents.host({ kind: 'onboarding', action: 'findProjects' }),
    );
  }

  override render(): TemplateResult | typeof nothing {
    const found = this.read();
    if (!found) return nothing;
    if (found.status === 'read') {
      const unavailable = found.unavailable.map(
        (source) => HISTORY_SOURCE_NAMES[source],
      );
      return html`
        ${unavailable.length ? html`<p class="caption" role="alert">${renderToneLine('warning', `Could not read projects from ${unavailable.join(', ')}.`)}</p>` : nothing}
        ${found.projects.length ? this.renderFound(found.projects) : html`<div class="row"><span class="row-text caption" role="status">No other project folders found.</span>${this.refresh()}</div>`}
      `;
    }
    if (found.status === 'reading') {
      return html`<p class="row caption" role="status">
        Looking for local project folders…
      </p>`;
    }
    return renderRow({
      lead: waIcon(ACTION_ICON.search),
      name: 'From your other agents',
      detail: sourceMarks(Struct.keys(HISTORY_SOURCE_NAMES)),
      end: renderLabeledActionButton({
        id: 'findProjects',
        text: 'Find',
        label: 'Find my projects',
        kind: 'secondary',
        onClick: () => this.scan(),
      }),
    });
  }
  private refresh(): TemplateResult {
    return renderIconActionButton({
      id: 'refreshProjects',
      icon: ACTION_ICON.refresh,
      label: 'Search again',
      onClick: () => this.scan(),
    });
  }
  private renderFound(projects: readonly FoundProject[]): TemplateResult {
    // Limit a previous selection to the current search, in display order.
    const suggestedOnly =
      this.picked === undefined &&
      projects.some((project) => project.suggested);
    const picked = new Set<string>();
    for (const { path, suggested } of projects)
      if (this.picked?.has(path) ?? (!suggestedOnly || suggested))
        picked.add(path);
    return html`<div class="row">
        <wa-checkbox
          id="selectProjects"
          .checked=${live(picked.size > 0)}
          .indeterminate=${live(
            picked.size > 0 && picked.size < projects.length,
          )}
          @change=${({ currentTarget }: { currentTarget: WaCheckbox }) => {
            this.picked = new Set(
              currentTarget.checked ? projects.map(({ path }) => path) : [],
            );
          }}
        >
          <span class="row-name">
            ${picked.size} of ${projects.length} selected
          </span>
        </wa-checkbox>
        <span class="row-text"></span>
        <span class="row-end"
          >${this.refresh()}
          ${renderLabeledActionButton({
            id: 'openProjects',
            icon: ACTION_ICON.openProject,
            text: 'Open',
            label:
              picked.size > 0
                ? `Open ${formatResultCount(picked.size, 'project')}`
                : 'Open projects',
            kind: 'secondary',
            disabled: picked.size === 0,
            onClick: () => {
              const paths = [...picked];
              if (Arr.isReadonlyArrayNonEmpty(paths))
                this.dispatchEvent(
                  SessionUiEvents.host({
                    kind: 'openFoundProjects',
                    paths,
                  }),
                );
            },
          })}
        </span>
      </div>
      <ul class="projects">
        ${repeat(
          projects,
          ({ path }) => path,
          (project) =>
            html`<li class="project">
              <wa-checkbox
                .checked=${live(picked.has(project.path))}
                @change=${({
                  currentTarget,
                }: {
                  currentTarget: WaCheckbox;
                }) => {
                  const next = new Set(picked);
                  if (currentTarget.checked) next.add(project.path);
                  else next.delete(project.path);
                  this.picked = next;
                }}
              >
                <span class="project-name">${project.name}</span>
                <span class="project-facts"
                  >${sourceMarks(project.sources)}
                  ${joinFacts([
                    project.sessions > 0 &&
                      formatResultCount(project.sessions, 'session'),
                    formatRelativeTime(
                      ageOf(project.lastActiveMs, this.ticker.now),
                    ),
                  ])}</span
                >
                <span class="project-path"><bdi>${project.path}</bdi></span>
              </wa-checkbox>
            </li>`,
        )}
      </ul>`;
  }
}
declare global {
  interface HTMLElementTagNameMap {
    'project-finder': ProjectFinder;
  }
}
