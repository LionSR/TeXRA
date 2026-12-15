// Third-party imports
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import { html, css, nothing, unsafeCSS, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { unsafeSVG } from 'lit/directives/unsafe-svg.js';

// Local imports
import {
  SUBSCRIPTION_AUTH_PROVIDERS,
  SUBSCRIPTION_ROUTES,
  isModelOptionAvailable,
} from '@texra-ai/worldline/schemas';
import { PLAN_ROUTES } from '@texra-ai/llm';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';
import { makerIcon } from '@ui/copy/makerIcons';
import { commandCatalogById } from '@texra/shared/commands/catalog';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type {
  HostSnapshot,
  SetupModel,
} from '@texra/shared/session/hostSnapshot';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SUBSCRIPTION_AUTH_COPY } from '@ui/copy/accountAuth';
import { modelAvailabilityLabel, OWN_API_KEYS } from '@ui/copy/modelAccess';
import {
  ONBOARDING_CHOICE_API_KEY,
  ONBOARDING_CHOICE_SKIP_LABEL,
  ONBOARDING_OPEN_WALKTHROUGH,
  ONBOARDING_SETUP_HANDOFF,
  ONBOARDING_WAYS,
  TEXRA_TAGLINE,
  WELCOME_TITLE,
} from '@ui/copy/onboarding';
import { statusGlyph } from '@ui/copy/runStatus';
import { TEXRA_MARK_COLORS, TEXRA_MARK_SVG } from '@ui/copy/texraMark';
import { TexraElement } from '@ui/litBase';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import {
  captionDeclarations,
  pageTitleDeclarations,
} from '@ui/styles/commonViewStyles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import type { IconName } from '@ui/wa/iconNames';
import { statusMarkStyles } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

import {
  renderBand,
  renderProjectStarter,
  renderRow,
  welcomeBandStyles,
} from './welcomeBands';

/**
 * The first-run page, shown in place of the New-task state until the
 * onboarding funnel is done: the model providers a run can use now, the ways
 * to connect one, the ways to get a project in (the folders other agents'
 * history names, a starter for a folder with no LaTeX files), and the step
 * that ends the funnel. The host owns every fact on it
 * (`HostSnapshot.onboarding`, `.setup`, `.foundProjects`,
 * `.banners.gettingStarted`); the page holds only which found folders are
 * checked and which lists are open.
 */
@customElement('welcome-page')
export class WelcomePage extends TexraElement {
  static override styles = [
    TexraElement.styles,
    welcomeBandStyles,
    statusMarkStyles,
    css`
      :host {
        display: block;
        min-width: 0;
      }

      .page {
        box-sizing: border-box;
        max-width: 720px;
        margin-inline: auto;
        padding: var(--wa-space-xl) var(--wa-space-l);
      }

      .mark {
        display: block;
        width: fit-content;
        margin-bottom: var(--wa-space-m);
        --texra-mark-brace: light-dark(
          ${unsafeCSS(TEXRA_MARK_COLORS.light.brace)},
          ${unsafeCSS(TEXRA_MARK_COLORS.dark.brace)}
        );
        --texra-mark-letter: light-dark(
          ${unsafeCSS(TEXRA_MARK_COLORS.light.letter)},
          ${unsafeCSS(TEXRA_MARK_COLORS.dark.letter)}
        );
      }

      .mark svg {
        display: block;
        height: 40px;
      }

      h1 {
        margin: 0 0 var(--wa-space-2xs);
        ${pageTitleDeclarations}
      }

      .tagline {
        margin: 0;
        color: var(--color-text-secondary);
      }

      .bands {
        margin-top: var(--wa-space-xl);
      }

      .ready {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
      }

      .quiet {
        ${captionDeclarations}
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

  private send(command: HostCommand): void {
    this.dispatchEvent(SessionUiEvents.host(command));
  }

  private onboarding(
    action: Extract<HostCommand, { kind: 'onboarding' }>['action'],
  ): void {
    this.send({ kind: 'onboarding', action });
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
    return renderRow({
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
    const { setup, onboarding } = this.host;
    const { ready } = setup;
    const activePlans = new Set(
      setup.models
        .filter(isModelOptionAvailable)
        .map((model) => model.usageRoute),
    );
    const accounts = SUBSCRIPTION_AUTH_PROVIDERS.filter(
      (provider) => !activePlans.has(SUBSCRIPTION_ROUTES[provider]),
    );
    const plans = CODING_PLAN_SUBSCRIPTIONS.filter(
      (plan) => !activePlans.has(plan.usageRoute),
    );
    const adding = this.addingModels ?? !ready;
    return renderBand({
      id: 'welcome-models',
      name: 'Models',
      rows: html`${setup.models.map((model) => this.renderModel(model))}
      ${
        ready
          ? renderRow({
              lead: waIcon(ACTION_ICON.add),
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
        adding
          ? accounts.map((provider, index) => {
              const account = SUBSCRIPTION_AUTH_COPY[provider];
              return this.renderWay({
                id: `onboarding-${provider}`,
                icon:
                  makerIcon(
                    PLAN_ROUTES[SUBSCRIPTION_ROUTES[provider]].provider,
                  ) ?? 'comments',
                name: account.subscriptionLabel,
                detail: account.connect.description,
                action: 'Sign in',
                primary: onboarding === 'needs-credential' && index === 0,
                onClick: () =>
                  this.send({ kind: 'signInSubscription', provider }),
              });
            })
          : nothing
      }
      ${
        adding && plans.length
          ? this.renderWay({
              id: 'onboardingCodingPlans',
              icon: 'gem',
              name: plans.map((plan) => plan.displayName).join(' or '),
              detail: 'Connect a coding plan with its API key',
              action: 'Set up',
              primary: false,
              onClick: () =>
                this.send({
                  kind: 'openSettings',
                  target: 'models/subscriptions',
                }),
            })
          : nothing
      }
      ${
        adding
          ? this.renderWay({
              id: 'onboardingApiKeyButton',
              icon: ACTION_ICON.apiKey,
              name: OWN_API_KEYS.label,
              detail: ONBOARDING_CHOICE_API_KEY.description,
              action: 'Add a key',
              primary: false,
              onClick: () => this.onboarding('setApiKey'),
            })
          : nothing
      }`,
    });
  }

  private renderModel(model: SetupModel): TemplateResult {
    const access = modelAvailabilityLabel(model);
    return isModelOptionAvailable(model)
      ? renderRow({
          lead: waIcon(makerIcon(model.provider) ?? 'cube'),
          name: model.label,
          detail: access,
          end: html`<span class="ready status-mark tone-success"
            >${waIcon(statusGlyph({ tone: 'success' }))} Ready</span
          >`,
        })
      : renderRow({
          lead: waIcon(statusGlyph({ tone: 'warning' })),
          name: model.label,
          end: html`<span class="quiet">${access}</span>`,
        });
  }

  /** The band of ways to get a project in: the folders other agents'
   *  history names, on a host whose window opens several, and a starter
   *  for a folder with no LaTeX files, on a host that makes one. */
  private renderProjects(): TemplateResult | typeof nothing {
    const { foundProjects, banners } = this.host;
    if (foundProjects === null && !banners.gettingStarted) return nothing;
    return renderBand({
      id: 'welcome-projects',
      name: 'Projects',
      rows: html`${
        foundProjects === null
          ? nothing
          : renderRow({
              lead: waIcon(ACTION_ICON.search),
              name: 'Find my projects',
              detail:
                'Choose folders from your local agent history in Settings.',
              end: renderLabeledActionButton({
                id: 'welcomeProjectSettings',
                text: 'Open project settings',
                kind: 'secondary',
                onClick: () =>
                  this.send({ kind: 'openSettings', target: 'projects' }),
              }),
            })
      }
      ${
        banners.gettingStarted
          ? renderProjectStarter({
              start: (action) => this.send({ kind: 'gettingStarted', action }),
            })
          : nothing
      }`,
    });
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
          text:
            this.host.foundProjects === null
              ? commandCatalogById['texra.runSetupAssistant'].title
              : 'Set up with Coordinator',
          tooltip:
            this.host.foundProjects === null
              ? ONBOARDING_SETUP_HANDOFF
              : 'Check model access and dependencies, then choose a first task.',
          kind: 'primary',
          onClick: () => this.onboarding('runSetup'),
        })}
      </div>
    </div>`;
  }

  override render(): TemplateResult {
    return html`<div class="page">
      <section id="welcomePage" aria-labelledby="welcome-title">
        <span class="mark">${unsafeSVG(TEXRA_MARK_SVG)}</span>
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
