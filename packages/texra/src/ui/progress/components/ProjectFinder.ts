// Third-party imports
import '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { repeat } from 'lit/directives/repeat.js';

// Local imports
import { formatResultCount, joinFacts } from '@texra-ai/worldline/schemas';
import type {
  FoundProject,
  HostSnapshot,
} from '@texra/shared/session/hostSnapshot';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { HISTORY_SOURCE_NAMES, HISTORY_SOURCES } from '@ui/copy/onboarding';
import { TexraSignalElement } from '@ui/litBase';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { renderRow, welcomeBandStyles } from './welcomeBands';

/** One folder selection for the welcome page and desktop settings. */
@customElement('project-finder')
export class ProjectFinder extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    welcomeBandStyles,
    css`
      :host {
        display: block;
        --row-lead-width: 1.25rem;
        --row-text-inset: calc(var(--row-lead-width) + var(--wa-space-s));
      }
      .quiet {
        ${captionDeclarations}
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
        font-family: var(--wa-font-family-code);
        ${captionDeclarations}
        overflow-wrap: anywhere;
      }

      .project-facts {
        ${captionDeclarations}
        text-align: end;
        font-variant-numeric: tabular-nums;
      }

      .row-end {
        display: flex;
        align-items: center;
        gap: var(--wa-space-xs);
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

  @property({ type: Boolean }) reviewing = false;

  private scan(): void {
    this.dispatchEvent(
      SessionUiEvents.host({ kind: 'onboarding', action: 'findProjects' }),
    );
  }

  override render(): TemplateResult | typeof nothing {
    const found = this.read();
    if (!found) return nothing;
    if (found.status === 'read') {
      const unavailable =
        found.unavailable?.map((source) => HISTORY_SOURCE_NAMES[source]) ?? [];
      return html`
        ${unavailable.length ? html`<p class="quiet" role="alert">Could not read history from ${unavailable.join(', ')}.</p>` : nothing}
        ${found.projects.length ? this.renderFound(found.projects) : html`<div class="row"><span class="row-text quiet" role="status">No other project folders found.</span>${this.refresh()}</div>`}
      `;
    }
    if (found.status === 'reading') {
      return html`<p class="row quiet" role="status">
        Looking for local project folders…
      </p>`;
    }
    return renderRow({
      lead: waIcon(ACTION_ICON.search),
      name: 'Bring in your projects',
      detail: `Find folders you worked in with ${HISTORY_SOURCES}.`,
      end: renderLabeledActionButton({
        id: 'welcomeFindProjectsButton',
        text: 'Find my projects',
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
  /** The checked folders among `projects`. */
  private pickedAmong(projects: readonly FoundProject[]): readonly string[] {
    const paths = projects.map(({ path }) => path);
    if (this.picked !== undefined) {
      const { picked } = this;
      return paths.filter((path) => picked.has(path));
    }
    const suggested = projects
      .filter((project) => project.suggested)
      .map(({ path }) => path);
    return suggested.length > 0 ? suggested : paths;
  }

  private renderFound(projects: readonly FoundProject[]): TemplateResult {
    const picked = this.pickedAmong(projects);
    const pick = (paths: Iterable<string>) => {
      this.picked = new Set(paths);
    };
    return html`<div class="row">
        <wa-checkbox
          id="welcomeProjectsCheckbox"
          .checked=${live(picked.length > 0)}
          .indeterminate=${live(
            picked.length > 0 && picked.length < projects.length,
          )}
          @change=${(event: Event) => {
            // cast: the listener is on the `wa-checkbox` this template
            // renders.
            pick(
              (event.target as HTMLInputElement).checked
                ? projects.map(({ path }) => path)
                : [],
            );
          }}
        >
          <span class="row-name">
            ${
              this.reviewing
                ? `${picked.length} of ${projects.length} selected`
                : picked.length > 0
                  ? `Open ${formatResultCount(picked.length, 'project')}`
                  : 'Open projects'
            }
          </span>
        </wa-checkbox>
        <span class="row-text"></span>
        <span class="row-end"
          >${this.refresh()}
          ${renderLabeledActionButton({
            id: 'welcomeReviewProjectsButton',
            text: this.reviewing ? 'Hide' : `Review all ${projects.length}`,
            expanded: this.reviewing,
            kind: 'ghost',
            className: 'is-compact',
            onClick: () => {
              this.reviewing = !this.reviewing;
            },
          })}
          ${renderLabeledActionButton({
            id: 'welcomeOpenProjectsButton',
            icon: 'folder-open',
            text: 'Open',
            label:
              picked.length > 0
                ? `Open ${formatResultCount(picked.length, 'project')}`
                : 'Open projects',
            kind: 'secondary',
            disabled: picked.length === 0,
            onClick: () => {
              const [first, ...rest] = picked;
              if (first !== undefined)
                this.dispatchEvent(
                  SessionUiEvents.host({
                    kind: 'openFoundProjects',
                    paths: [first, ...rest],
                  }),
                );
            },
          })}
        </span>
      </div>
      ${
        this.reviewing
          ? html`<ul class="projects">
              ${repeat(
                projects,
                ({ path }) => path,
                (project) =>
                  html`<li class="project">
                    <wa-checkbox
                      .checked=${live(picked.includes(project.path))}
                      @change=${(event: Event) =>
                        // cast: the listener is on this `wa-checkbox`.
                        pick(
                          (event.target as HTMLInputElement).checked
                            ? [...picked, project.path]
                            : picked.filter((path) => path !== project.path),
                        )}
                    >
                      <span class="project-name">${project.name}</span>
                      <span class="project-facts"
                        >${joinFacts([
                          project.sources
                            .map((source) => HISTORY_SOURCE_NAMES[source])
                            .join(', '),
                          formatResultCount(project.sessions, 'session'),
                          project.lastActive,
                        ])}</span
                      >
                      <span class="project-path"
                        ><bdi>${project.path}</bdi></span
                      >
                    </wa-checkbox>
                  </li>`,
              )}
            </ul>`
          : nothing
      }`;
  }
}
declare global {
  interface HTMLElementTagNameMap {
    'project-finder': ProjectFinder;
  }
}
