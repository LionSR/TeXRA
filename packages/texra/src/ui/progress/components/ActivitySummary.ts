// Third-party imports
import type { Signal } from '@lit-labs/signals';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { guard } from 'lit/directives/guard.js';

// Local imports - session
import {
  getBasename,
  getFileStem,
  planOf,
  runViewOf,
  transcriptOf,
  type RunView,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import { transcriptTail } from '@texra-ai/worldline/transcript';
import type { Surface } from '@texra/shared/session/surface';
import {
  activityResources,
  agentAncestors,
  hasDesktopChildren,
  type ActivityResource,
} from '@ui/progress/desktopActivity';
import { SessionUiEvents } from '@ui/progress/uiEvents';

// Local imports - presentation
import { TexraSignalElement } from '@ui/litBase';
import { fillColumnDeclarations } from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import { renderEmptyMessage } from '@ui/wa/emptyState';
import type { IconName } from '@ui/wa/iconNames';
import { iconGlyph } from '@ui/wa/webAwesomeIcons';
import {
  buildFileLinkSpan,
  FILE_LINK,
  fileLinkTarget,
} from '../formatters/htmlBuilders';
import {
  activitySectionStyles,
  renderActivitySection,
} from './activitySection';
import { delegateKeyActivation } from './composedPath';
import './BackgroundTasksPanel';
import './PlanView';

/** A resource's icon says its type. */
function resourceIcon({ kind, name }: ActivityResource): IconName {
  if (kind === 'search' || kind === 'page') return 'globe';
  const extension = getBasename(name).slice(getFileStem(name).length + 1);
  switch (extension.toLowerCase()) {
    case 'pdf':
      return 'file-pdf';
    case 'csv':
    case 'tsv':
    case 'xlsx':
    case 'xls':
      return 'table-columns';
    case 'png':
    case 'jpg':
    case 'jpeg':
    case 'svg':
    case 'webp':
    case 'gif':
      return 'image';
    case 'zip':
      return 'box-archive';
    default:
      return 'file-lines';
  }
}

/** Desktop's activity drawer. Files follow the selected transcript; jobs
 * and the plan stay with the agent while inspecting a job. */
@customElement('activity-summary')
export class ActivitySummary extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    activitySectionStyles,
    css`
      :host {
        ${fillColumnDeclarations}
      }
      .sections {
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: var(--wa-space-xs) var(--wa-space-xs) var(--wa-space-m);
      }
      .sections > * + * {
        margin-block-start: var(--wa-space-m);
      }
      .summary-row {
        text-decoration: none;
      }
      .resource-name,
      .resource-folder {
        ${truncateDeclarations}
      }
      .resource-folder {
        max-width: 12ch;
      }
      .summary-row .icon-glyph {
        color: var(--color-text-secondary);
      }
    `,
  ];

  @property({ attribute: false }) snapshots!: Signal.State<SessionView | null>;
  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) controls!: Surface['runs'];

  override render() {
    const view = this.snapshots.get();
    if (!view || runViewOf(view.listing, this.run.id) !== this.run)
      return nothing;
    const transcript = transcriptOf(view, this.run.id);
    // Streaming text changes neither a file's path nor a call's outcome.
    const base = transcript && transcriptTail(transcript).base;
    const { run } = this;
    const controls = this.controls.get(run.id);
    return guard([base, view.listing, run, this.controls], () => {
      const owner =
        run.identity.kind === 'agent'
          ? run
          : (agentAncestors(view.listing, run).next().value ?? run);
      const { outputs, sources } = activityResources(run, base);
      const plan =
        !owner.program && owner.identity.kind !== 'process'
          ? planOf(owner)
          : null;
      const work = hasDesktopChildren(owner);
      const resources = (heading: string, rows: ActivityResource[]) =>
        renderActivitySection(
          this,
          run.id,
          controls,
          'activity:' + heading,
          heading,
          rows.length,
          (limit) =>
            html`${rows.slice(0, limit).map((row) => this.renderResource(row))}`,
        );
      return html`
        <div
          class="sections"
          @click=${this.openFile}
          @keydown=${this.handleKey}
        >
          ${resources('Outputs', outputs)}
          ${
            work
              ? html`<background-tasks-panel
                  side
                  .activity=${{ owner, view: view.listing }}
                  .controls=${this.controls.get(owner.id)}
                  .selected=${run.id}
                ></background-tasks-panel>`
              : nothing
          }
          ${resources('Sources', sources)}
          ${plan ? html`<plan-view side .plan=${plan} .runId=${owner.id} .controls=${this.controls}></plan-view>` : nothing}
          ${!work && !plan && !outputs.length && !sources.length ? renderEmptyMessage('No activity yet.') : nothing}
        </div>
      `;
    });
  }

  private renderResource(resource: ActivityResource): TemplateResult {
    const { kind, name } = resource;
    const file = kind === 'file';
    const web = kind === 'search' || kind === 'page';
    const label = web ? name : getBasename(name);
    // Two files of one name are told apart by the folder they are in.
    const folder = file && getBasename(name.slice(0, -label.length - 1));
    const content = html`
      ${iconGlyph(resourceIcon(resource))}
      <bdi class="resource-name">${label || (web ? 'Web search' : 'File')}</bdi>
      ${folder ? html`<bdi class="summary-meta resource-folder">${folder}</bdi>` : nothing}
    `;
    return file
      ? buildFileLinkSpan(name, content, { className: 'summary-row' })
      : html`<div class="summary-row" title=${name}>${content}</div>`;
  }

  private handleKey(event: KeyboardEvent): void {
    delegateKeyActivation(event, FILE_LINK, () => this.openFile(event));
  }

  private openFile(event: Event): void {
    const file = fileLinkTarget(event);
    if (file)
      this.dispatchEvent(SessionUiEvents.host({ kind: 'openFile', ...file }));
  }
}
