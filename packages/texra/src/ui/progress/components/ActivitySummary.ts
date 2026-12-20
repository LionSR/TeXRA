// Third-party imports
import type { Signal } from '@lit-labs/signals';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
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
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { TexraSignalElement } from '@ui/litBase';
import { fillColumnDeclarations } from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import { renderIconActionButton } from '@ui/wa/actionButtons';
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

/** The compact type column distinguishes a workspace document from an
 * attachment or a search. Short extensions also disambiguate cut-off names. */
function resourceLabel(
  kind: ActivityResource['kind'],
  name: string,
): { icon: IconName; type: string } {
  if (kind === 'search') return { icon: 'globe', type: 'Web search' };
  if (kind === 'page') return { icon: 'globe', type: 'Web page' };
  const extension = getBasename(name)
    .slice(getFileStem(name).length + 1)
    .toLowerCase();
  if (extension === 'pdf') return { icon: 'file-pdf', type: 'PDF' };
  if (['csv', 'tsv', 'xlsx', 'xls'].includes(extension))
    return { icon: 'table-columns', type: 'Sheet' };
  if (['png', 'jpg', 'jpeg', 'svg', 'webp', 'gif'].includes(extension))
    return { icon: 'image', type: 'Image' };
  if (extension === 'zip') return { icon: 'box-archive', type: 'File' };
  return {
    icon: 'file-lines',
    type: extension && extension.length <= 5 ? extension.toUpperCase() : 'File',
  };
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
      header {
        display: flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        padding: var(--wa-space-s) var(--wa-space-m);
      }
      h2 {
        flex: 1;
        margin: 0;
        font-size: var(--font-size-reading);
        font-weight: var(--font-weight-semibold);
      }
      .sections {
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 0 var(--wa-space-xs) var(--wa-space-m);
      }
      .sections > * + * {
        margin-block-start: var(--wa-space-m);
      }
      .summary-row {
        text-decoration: none;
      }
      .resource-name {
        ${truncateDeclarations}
      }
      .resource-full {
        overflow-wrap: anywhere;
      }
      .summary-row .icon-glyph {
        color: var(--color-text-secondary);
      }
    `,
  ];

  @property({ attribute: false }) snapshots!: Signal.State<SessionView | null>;
  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) controls!: Surface['runs'];
  @property({ attribute: false }) close!: () => void;
  @state() private detailed = false;

  override render() {
    const view = this.snapshots.get();
    if (!view || runViewOf(view.listing, this.run.id) !== this.run)
      return nothing;
    const transcript = transcriptOf(view, this.run.id);
    // Streaming text changes neither a file's path nor a call's outcome.
    const base = transcript && transcriptTail(transcript).base;
    const { run, detailed } = this;
    const controls = this.controls.get(run.id);
    return guard([base, view.listing, run, this.controls, detailed], () => {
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
        <header>
          <h2>Summary</h2>
          ${
            work || outputs.length || sources.length
              ? renderIconActionButton({
                  id: 'activity-details',
                  icon: 'list-ul',
                  label: detailed ? 'Hide details' : 'Show details',
                  pressed: detailed,
                  onClick: () => {
                    this.detailed = !detailed;
                  },
                })
              : nothing
          }
          ${renderIconActionButton({
            id: 'activity-close',
            icon: ACTION_ICON.dismiss,
            label: 'Close activity',
            onClick: this.close,
          })}
        </header>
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
                  ?detailed=${detailed}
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

  private renderResource({ kind, name }: ActivityResource): TemplateResult {
    const web = kind === 'search' || kind === 'page';
    const label = web || this.detailed ? name : getBasename(name);
    const { icon, type } = resourceLabel(kind, name);
    const content = html`
      ${iconGlyph(icon)}
      <bdi class=${this.detailed ? 'resource-full' : 'resource-name'}
        >${label || type}</bdi
      >
      ${label ? html`<span class="summary-meta">${type}</span>` : nothing}
    `;
    return kind === 'file'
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
