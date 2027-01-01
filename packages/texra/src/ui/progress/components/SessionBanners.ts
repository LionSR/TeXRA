/**
 * `<session-banners>`: the one warning slot above the launch composer. The
 * host raises up to four warnings (the background service offline, a
 * credential that stopped working, missing tools, a folder's tasks running
 * in this window only); the slot shows the first that is visible, in that
 * order, because each blocks the next: with the service away no task
 * starts, and without a key nothing runs. Tasks running
 * in this window still run, so that notice yields to every other. Each
 * warning dispatches its own `host.request` command. The onboarding and
 * "no LaTeX files yet" cards are not warnings: they take the hero's place.
 */
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { formatWordList } from '@texra-ai/worldline/schemas';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type {
  HostSnapshot,
  MissingTool,
} from '@texra/shared/session/hostSnapshot';
import {
  INSTRUCTION_ACTION,
  INSTRUCTION_ACTION_BUTTON_LABELS,
} from '@ui/copy/instructionActions';
import { CREDENTIAL_LOST_NOTICE } from '@ui/copy/onboarding';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { TexraElement } from '@ui/litBase';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { renderNotice } from '@ui/wa/notice';

/** `formatWordList(names, 'and')` in parts, so each name can be a link. */
const NAME_LIST = new Intl.ListFormat('en', { type: 'conjunction' });

@customElement('session-banners')
export class SessionBanners extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
        min-width: 0;
      }
      .slot {
        padding-bottom: calc(var(--message-gap) + var(--wa-space-2xs));
      }
    `,
  ];

  @property({ attribute: false }) banners!: HostSnapshot['banners'];

  private send(command: HostCommand): void {
    this.dispatchEvent(SessionUiEvents.host(command));
  }

  /** Shown only once a credential that worked stops working (the host raises
   *  it after a first task has finished). Until then the welcome page is
   *  the one prompt, so the banner never repeats it on a first install. */
  private apiKeyBanner(): TemplateResult {
    return renderNotice({
      id: 'apiKeyBanner',
      tone: 'warning',
      role: 'alert',
      body: CREDENTIAL_LOST_NOTICE,
      actions: html`${renderLabeledActionButton({
        id: 'apiKeyBannerSubscriptions',
        icon: ACTION_ICON.signIn,
        text: 'Subscriptions',
        onClick: () =>
          this.send({
            kind: 'openSettings',
            target: 'models/subscriptions',
          }),
      })}${renderLabeledActionButton({
        id: 'apiKeyBannerButton',
        icon: ACTION_ICON.apiKey,
        text: INSTRUCTION_ACTION_BUTTON_LABELS[INSTRUCTION_ACTION.SET_API_KEY],
        onClick: () => this.send({ kind: 'onboarding', action: 'setApiKey' }),
      })}`,
    });
  }

  /** One sentence naming what is missing and what TeXRA can't do without it.
   *  Interchangeable tools (GraphicsMagick, ImageMagick) read as one "or". */
  private dependencyBanner(tools: readonly MissingTool[]): TemplateResult {
    const install = () => this.send({ kind: 'openInstallGuide' });
    const groups = tools.map((tool) => formatWordList(tool.labels, 'or'));
    const single = groups.length === 1 ? groups[0] : undefined;
    // One tool: its name is plain text and Install guide opens the guide.
    // Several: each name is its own install-guide link.
    const names = single
      ? html`<bdi dir="auto">${single}</bdi>`
      : NAME_LIST.formatToParts(groups).map((part) =>
          part.type === 'literal'
            ? part.value
            : html`<button
                type="button"
                class="clickable-link"
                aria-label=${`Open the ${part.value} install guide`}
                @click=${install}
              >
                <bdi dir="auto">${part.value}</bdi>
              </button>`,
        );
    return renderNotice({
      id: 'dependencyBanner',
      tone: 'warning',
      role: 'status',
      body: html`${names} ${single ? "isn't" : "aren't"} installed, so TeXRA
      can't turn PDF figures into images.`,
      actions: html`
        ${
          single
            ? renderLabeledActionButton({
                icon: ACTION_ICON.guide,
                text: 'Install guide',
                onClick: install,
              })
            : nothing
        }
        ${renderLabeledActionButton({
          id: 'dependencyRecheckButton',
          icon: ACTION_ICON.refresh,
          text: 'Check again',
          onClick: () => this.send({ kind: 'recheckDependencies' }),
        })}
        ${renderIconActionButton({
          id: 'dependencyDismissButton',
          icon: ACTION_ICON.dismiss,
          label: 'Hide for now',
          onClick: () =>
            this.send({ kind: 'dismissBanner', banner: 'dependency' }),
        })}
      `,
    });
  }

  override render(): TemplateResult | typeof nothing {
    const { apiKey, dependency, service } = this.banners;
    let warning: TemplateResult;
    if (service?.kind === 'offline') {
      warning = renderNotice({
        id: 'serviceOfflineBanner',
        tone: 'warning',
        role: 'status',
        body: service.reason,
      });
    } else if (apiKey) {
      warning = this.apiKeyBanner();
    } else if (dependency !== null) {
      warning = this.dependencyBanner(dependency);
    } else if (service?.kind === 'local') {
      warning = renderNotice({
        id: 'serviceLocalBanner',
        tone: 'warning',
        role: 'status',
        body: service.reason,
      });
    } else {
      return nothing;
    }
    return html`<div class="slot">${warning}</div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'session-banners': SessionBanners;
  }
}
