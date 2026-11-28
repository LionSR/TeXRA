// Third-party imports
import '@awesome.me/webawesome/dist/components/checkbox/checkbox.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { repeat } from 'lit/directives/repeat.js';

// Local imports
import { isModelOptionAvailable, joinFacts } from '@texra-ai/worldline/schemas';
import { commandCatalogById } from '@texra/shared/commands/catalog';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type {
  FoundProject,
  HostSnapshot,
  SetupModel,
} from '@texra/shared/session/hostSnapshot';
import { SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { modelAvailabilityLabel, OWN_API_KEYS } from '@ui/copy/modelAccess';
import {
  HISTORY_SOURCE_NAMES,
  HISTORY_SOURCES,
  ONBOARDING_CHOICE_API_KEY,
  ONBOARDING_CHOICE_CHATGPT,
  ONBOARDING_CHOICE_SKIP_LABEL,
  ONBOARDING_OPEN_WALKTHROUGH,
  ONBOARDING_SETUP_HANDOFF,
  ONBOARDING_WAYS,
  TEXRA_TAGLINE,
  WELCOME_TITLE,
} from '@ui/copy/onboarding';
import { TexraElement } from '@ui/litBase';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import {
  captionDeclarations,
  truncateDeclarations,
} from '@ui/styles/commonViewStyles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import type { IconName } from '@ui/wa/iconNames';
import { waIcon } from '@ui/wa/webAwesomeIcons';

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? '' : 's'}`;

/**
 * The first-run page, shown in place of the New-task state until the
 * onboarding funnel is done: the model providers a run can use now, the ways
 * to connect one, the folders other agents' history names (on a host whose
 * window opens several), and the step that ends the funnel. The host owns
 * every fact on it (`HostSnapshot.onboarding`, `.setupModels`,
 * `.foundProjects`); the page holds only which found folders are checked
 * and which lists are open.
 */
@customElement('welcome-page')
export class WelcomePage extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
        min-width: 0;
      }

      .page {
        box-sizing: border-box;
        container: welcome / inline-size;
        max-width: 720px;
        margin-inline: auto;
        padding: var(--wa-space-xl) var(--wa-space-l);
      }

      h1 {
        margin: 0 0 var(--wa-space-2xs);
        font-size: var(--font-size-h1);
        font-weight: var(--font-weight-semibold);
        letter-spacing: var(--letter-spacing-tight);
        line-height: var(--line-height-heading);
        text-wrap: balance;
      }

      .tagline {
        margin: 0;
        color: var(--color-text-secondary);
      }

      /* Each part of the page is one band: its name beside its rows, or
         above them where the page is narrow. */
      .bands {
        margin-top: var(--wa-space-xl);
        border-top: var(--border-thin) solid var(--color-border);
      }

      .band {
        display: grid;
        gap: var(--wa-space-2xs) var(--wa-space-xl);
        padding-block: var(--wa-space-s);
        border-bottom: var(--border-thin) solid var(--color-border);
      }

      .band-name {
        margin: 0;
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-normal);
        line-height: var(--row-height);
        color: var(--color-text-secondary);
      }

      .band-rows {
        min-width: 0;
      }

      @container welcome (min-width: 560px) {
        .band {
          grid-template-columns: 6rem minmax(0, 1fr);
        }
      }

      /* Rows share one leading column, so icons and checkboxes line up
         down the page. */
      .row {
        display: flex;
        align-items: center;
        gap: var(--wa-space-s);
        min-height: var(--row-height);
        padding-block: var(--wa-space-3xs);
      }

      .row-lead {
        display: grid;
        flex: none;
        place-items: center;
        width: 1.25rem;
        color: var(--color-text-secondary);
      }

      .row-text {
        flex: 1;
        min-width: 0;
      }

      .row-name {
        display: block;
        font-weight: var(--font-weight-medium);
        overflow-wrap: anywhere;
      }

      .row-detail {
        display: block;
        ${captionDeclarations}
        overflow-wrap: anywhere;
      }

      .row-end {
        flex: none;
      }

      .ready {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
        color: var(--color-success);
      }

      .quiet {
        ${captionDeclarations}
      }

      .project-tools {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--wa-space-s);
        padding-inline-start: calc(1.25rem + var(--wa-space-s));
      }

      .projects {
        max-height: 20rem;
        margin: 0;
        padding: 0;
        overflow-y: auto;
        list-style: none;
      }

      .project {
        display: flex;
        align-items: center;
        gap: var(--wa-space-s);
        min-height: var(--row-height);
      }

      .project wa-checkbox {
        flex: 1;
        min-width: 0;
      }

      .project wa-checkbox::part(label) {
        display: flex;
        align-items: baseline;
        gap: var(--wa-space-s);
        min-width: 0;
      }

      .project-name {
        flex: 0 1 auto;
        max-width: 70%;
        font-weight: var(--font-weight-medium);
        ${truncateDeclarations}
      }

      .project-path {
        flex: 1 1 0;
        min-width: 0;
        font-family: var(--wa-font-family-code);
        ${captionDeclarations}
        ${truncateDeclarations}
        /* A long path keeps its end, the folder's own name. */
        direction: rtl;
        text-align: start;
      }

      .project-facts {
        flex: none;
        ${captionDeclarations}
        font-variant-numeric: tabular-nums;
      }

      .footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: var(--wa-space-s);
        margin-top: var(--wa-space-l);
      }

      .footer-end {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: var(--wa-space-s);
        margin-inline-start: auto;
      }
    `,
  ];

  @property({ attribute: false }) host!: HostSnapshot;

  /** Whether the ways to connect a model show. Unset until toggled: they
   *  then show exactly while no provider is ready. */
  @state() private addingModels: boolean | undefined;

  /** The found folders checked, by path. Unset until the user changes it:
   *  the suggested ones are then checked, or all when none is. */
  @state() private picked: ReadonlySet<string> | undefined;

  @state() private reviewing = false;

  private send(command: HostCommand): void {
    this.dispatchEvent(SessionUiEvents.host(command));
  }

  private onboarding(
    action: Extract<HostCommand, { kind: 'onboarding' }>['action'],
  ): void {
    this.send({ kind: 'onboarding', action });
  }

  private renderRow(row: {
    readonly lead: TemplateResult;
    readonly name: string;
    readonly detail?: string;
    readonly end: TemplateResult | typeof nothing;
  }): TemplateResult {
    return html`<div class="row">
      <span class="row-lead" aria-hidden="true">${row.lead}</span>
      <span class="row-text">
        <span class="row-name">${row.name}</span>
        ${
          row.detail === undefined
            ? nothing
            : html`<span class="row-detail">${row.detail}</span>`
        }
      </span>
      <span class="row-end">${row.end}</span>
    </div>`;
  }

  private renderWay(way: {
    readonly id: string;
    readonly icon: IconName;
    readonly name: string;
    readonly detail: string;
    readonly action: string;
    readonly primary: boolean;
    readonly onClick: () => void;
  }): TemplateResult {
    return this.renderRow({
      lead: waIcon(way.icon),
      name: way.name,
      detail: way.detail,
      end: renderLabeledActionButton({
        id: way.id,
        text: way.action,
        label: `${way.name}. ${way.detail}`,
        kind: way.primary ? 'primary' : 'secondary',
        onClick: way.onClick,
      }),
    });
  }

  private renderModels(): TemplateResult {
    const { setupModels, onboarding } = this.host;
    // A provider with no key is one of the ways below, not a row; one whose
    // key could not be read is shown, saying so.
    const shown = setupModels.filter(
      (model) => model.availability !== 'missing-key',
    );
    const ready = shown.some(isModelOptionAvailable);
    const adding = this.addingModels ?? !ready;
    const chatGptPays = setupModels.some(
      (model) => model.usageRoute === 'chatgpt-subscription',
    );
    return html`<section class="band" aria-labelledby="welcome-models">
      <h2 id="welcome-models" class="band-name">Models</h2>
      <div class="band-rows">
        ${shown.map((model) => this.renderModel(model))}
        ${
          ready
            ? this.renderRow({
                lead: waIcon('plus'),
                name: 'Add more models',
                end: renderLabeledActionButton({
                  id: 'welcomeAddModelsButton',
                  text: adding ? 'Hide' : 'Show',
                  expanded: adding,
                  kind: 'ghost',
                  className: 'is-compact',
                  onClick: () => {
                    this.addingModels = !adding;
                  },
                }),
              })
            : nothing
        }
        ${
          adding && !chatGptPays
            ? this.renderWay({
                id: 'onboardingChatGptButton',
                icon: 'comments',
                name: SUBSCRIPTION_AUTH_COPY.chatgpt.subscriptionLabel,
                detail: ONBOARDING_CHOICE_CHATGPT.description,
                action: 'Sign in',
                // The one accent on the page: the step that ends the funnel
                // once a model is ready, the first way to connect one before.
                primary: onboarding === 'needs-credential',
                onClick: () => this.onboarding('signInChatGpt'),
              })
            : nothing
        }
        ${
          adding
            ? this.renderWay({
                id: 'onboardingApiKeyButton',
                icon: 'key',
                name: OWN_API_KEYS.label,
                detail: ONBOARDING_CHOICE_API_KEY.description,
                action: 'Add a key',
                primary: false,
                onClick: () => this.onboarding('setApiKey'),
              })
            : nothing
        }
      </div>
    </section>`;
  }

  private renderModel(model: SetupModel): TemplateResult {
    const access = modelAvailabilityLabel(model);
    return isModelOptionAvailable(model)
      ? this.renderRow({
          lead: waIcon('cube'),
          name: model.label,
          detail: access,
          end: html`<span class="ready">${waIcon('check')} Ready</span>`,
        })
      : this.renderRow({
          lead: waIcon('triangle-exclamation'),
          name: model.label,
          end: html`<span class="quiet">${access}</span>`,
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

  private renderProjects(): TemplateResult | typeof nothing {
    const found = this.host.foundProjects;
    if (found === null) return nothing;
    const sources = HISTORY_SOURCES;
    return html`<section class="band" aria-labelledby="welcome-projects">
      <h2 id="welcome-projects" class="band-name">Projects</h2>
      <div class="band-rows">
        ${
          found.status === 'read'
            ? found.projects.length === 0
              ? html`<p class="row quiet" role="status">
                  No other folders in your ${sources} history.
                </p>`
              : this.renderFound(found.projects)
            : found.status === 'reading'
              ? html`<p class="row quiet" role="status">
                  Looking for projects in your ${sources} history…
                </p>`
              : this.renderRow({
                  lead: waIcon('magnifying-glass'),
                  name: 'Bring in your projects',
                  detail: `TeXRA can read your ${sources} session history to find the folders you worked in.`,
                  end: renderLabeledActionButton({
                    id: 'welcomeFindProjectsButton',
                    text: 'Find my projects',
                    kind: 'secondary',
                    onClick: () => this.onboarding('findProjects'),
                  }),
                })
        }
      </div>
    </section>`;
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
            if ((event.target as HTMLInputElement).checked) {
              this.picked = undefined;
            } else {
              pick([]);
            }
          }}
        >
          <span class="row-name"
            >Open
            ${
              picked.length > 0 ? plural(picked.length, 'project') : 'projects'
            }</span
          >
          <span class="row-detail">From your ${HISTORY_SOURCES} history</span>
        </wa-checkbox>
        <span class="row-text"></span>
        <span class="row-end">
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
                ? `Open ${plural(picked.length, 'project')}`
                : 'Open projects',
            kind: 'secondary',
            disabled: picked.length === 0,
            onClick: () => {
              const [first, ...rest] = picked;
              if (first !== undefined)
                this.send({
                  kind: 'openFoundProjects',
                  paths: [first, ...rest],
                });
            },
          })}
        </span>
      </div>
      ${
        this.reviewing
          ? html`<div class="project-tools quiet">
                <span role="status"
                  >${picked.length} of ${projects.length} selected</span
                >
                <span>
                  ${renderLabeledActionButton({
                    text: 'Select all',
                    kind: 'ghost',
                    className: 'is-compact',
                    disabled: picked.length === projects.length,
                    onClick: () => pick(projects.map(({ path }) => path)),
                  })}
                  ${renderLabeledActionButton({
                    text: 'Select none',
                    kind: 'ghost',
                    className: 'is-compact',
                    disabled: picked.length === 0,
                    onClick: () => pick([]),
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
                        <span class="project-path" title=${project.path}
                          ><bdi>${project.path}</bdi></span
                        >
                      </wa-checkbox>
                      <span class="project-facts"
                        >${joinFacts([
                          project.sources
                            .map((source) => HISTORY_SOURCE_NAMES[source])
                            .join(', '),
                          plural(project.sessions, 'session'),
                          project.lastActive,
                        ])}</span
                      >
                    </li>`,
                )}
              </ul>`
          : nothing
      }`;
  }

  private renderFooter(): TemplateResult {
    const walkthrough = renderLabeledActionButton({
      id: 'onboardingWalkthroughButton',
      icon: ONBOARDING_OPEN_WALKTHROUGH.icon,
      text: ONBOARDING_OPEN_WALKTHROUGH.label,
      kind: 'ghost',
      className: 'is-compact',
      onClick: () => this.onboarding('openGettingStarted'),
    });
    if (this.host.onboarding === 'needs-credential') {
      return html`<div class="footer">
        ${walkthrough}
        <div class="footer-end">
          <span class="quiet">${ONBOARDING_WAYS}</span>
          ${renderLabeledActionButton({
            id: 'onboardingSkipButton',
            text: ONBOARDING_CHOICE_SKIP_LABEL,
            kind: 'ghost',
            onClick: () => this.onboarding('skip'),
          })}
        </div>
      </div>`;
    }
    return html`<div class="footer">
      ${walkthrough}
      <div class="footer-end">
        ${renderLabeledActionButton({
          id: 'onboardingSkipSetupButton',
          text: 'Skip setup',
          kind: 'ghost',
          onClick: () => this.onboarding('skipSetup'),
        })}
        ${renderLabeledActionButton({
          id: 'onboardingRunSetupButton',
          icon: 'rocket',
          text: commandCatalogById['texra.runSetupAssistant'].title,
          tooltip: ONBOARDING_SETUP_HANDOFF,
          kind: 'primary',
          onClick: () => this.onboarding('runSetup'),
        })}
      </div>
    </div>`;
  }

  override render(): TemplateResult {
    return html`<div class="page">
      <section id="welcomePage" aria-labelledby="welcome-title">
        <h1 id="welcome-title">${WELCOME_TITLE}</h1>
        <p class="tagline">${TEXRA_TAGLINE}</p>
        <div class="bands">${this.renderModels()} ${this.renderProjects()}</div>
        ${this.renderFooter()}
      </section>
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'welcome-page': WelcomePage;
  }
}
