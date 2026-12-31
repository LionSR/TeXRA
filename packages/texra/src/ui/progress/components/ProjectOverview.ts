/**
 * What has been happening in a project: the tasks that wait for the person,
 * the ones at work, and the latest ones by day, each with one line saying what
 * it asks, who works on it, or how its last answer opened. It stands under the
 * composer of a project's New-task page.
 */

import type { Signal } from '@lit-labs/signals';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { guard } from 'lit/directives/guard.js';
import { repeat } from 'lit/directives/repeat.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';

// Local imports - session
import {
  formatWordList,
  runViewOf,
  topRuns,
  type RunId,
  type RunView,
  type SessionListing,
} from '@texra-ai/worldline/schemas';
import { desktopChildren } from '@ui/progress/desktopActivity';
import type { SessionSurface } from '@ui/progress/sessionSurfaces';
import { SessionUiEvents } from '@ui/progress/uiEvents';

// Local imports - presentation
import { ageOf } from '@ui/copy/format';
import { nestedCountsLabel } from '@ui/copy/nestedRuns';
import { requestAsk } from '@ui/copy/requestCards';
import { RUN_SECTIONS, runNoticeText, runStatus } from '@ui/copy/runStatus';
import {
  compareTasks,
  isAtWork,
  taskHeading,
  taskSection,
} from '@ui/copy/taskHistory';
import { TickerController } from '@ui/litControllers/TickerController';
import { TexraSignalElement } from '@ui/litBase';
import { overlineDeclarations } from '@ui/styles/commonViewStyles';
import {
  buttonResetDeclarations,
  truncateDeclarations,
} from '@ui/styles/controlStyles';
import { toneStyles } from '@ui/styles/toneStyles';
import { statusMark } from '@ui/wa/statusIcons';
import { renderMarkdownHtml } from '../formatters/markdownRenderer';
import { relativeTimestamp } from '../formatters/timestampUtils';
import { renderedMarkdownStyles } from '../styles/logStyles';

/** Finished tasks the page lists. The rail and Search have the rest. */
const RECENT_SHOWN = 6;
/** Agents a task at work names before it counts the others. */
const AGENTS_NAMED = 4;

@customElement('project-overview')
export class ProjectOverview extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    ...renderedMarkdownStyles,
    toneStyles,
    css`
      :host {
        display: block;
      }

      section + section {
        margin-top: var(--wa-space-m);
      }

      h2 {
        margin: 0;
        padding: 0 var(--wa-space-xs) var(--wa-space-3xs);
        ${overlineDeclarations}
      }

      .row {
        position: relative;
        display: grid;
        grid-template-columns: 1em minmax(0, 1fr) auto;
        column-gap: var(--wa-space-xs);
        align-items: baseline;
        padding: var(--wa-space-xs);
        border-radius: var(--control-radius);
        font-size: var(--font-size);
        line-height: var(--line-height-normal);
      }

      .row:hover {
        background: var(--surface-hover);
      }

      .mark {
        color: var(--tone-color);
      }

      .title {
        padding: 0;
        ${buttonResetDeclarations}
        color: var(--wa-color-text-normal);
        font-weight: var(--font-weight-medium);
        text-align: start;
        ${truncateDeclarations}
      }

      /* The whole row opens its task. */
      .title::after {
        content: '';
        position: absolute;
        inset: 0;
        border-radius: inherit;
      }

      .title:focus-visible {
        outline: none;
      }

      .row:has(.title:focus-visible) {
        outline: var(--focus-ring-width) solid var(--wa-color-focus);
      }

      time {
        color: var(--color-text-secondary);
        font-size: var(--font-size-caption);
        font-variant-numeric: tabular-nums;
      }

      .line {
        grid-column: 2;
        display: -webkit-box;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        overflow: hidden;
        color: var(--color-text-secondary);
      }

      .line .katex {
        font-size: 1em;
      }

      .line :is(p, ul, ol, blockquote) {
        max-width: none;
        margin: 0;
        padding: 0;
        border: 0;
      }
    `,
  ];

  @property({ attribute: false }) view!: SessionListing;
  /** The store the tasks were read from. */
  @property({ attribute: false }) historyId?: string;
  @property({ attribute: false })
  readLatestReply?: SessionSurface['readLatestReply'];

  private readonly ticker = new TickerController(this, 30_000);

  // One read per task and time it last moved. A task that goes on is read
  // again when it next stands here.
  private readonly replies = new Map<
    RunId,
    { readonly at: number; readonly text: Signal.State<string> }
  >();

  private latestReply({ id, createdAt, lastTimestamp }: RunView): string {
    const held = this.replies.get(id);
    if (held?.at === lastTimestamp) return held.text.get();
    if (!this.readLatestReply || !this.historyId) return '';
    const { historyId } = this;
    const text = this.readLatestReply({ runId: id, historyId, createdAt });
    this.replies.set(id, { at: lastTimestamp, text });
    return text.get();
  }

  /** What a task asks, else why it stopped, else who works on it. */
  private stateLine(run: RunView): string | null {
    const { view } = this;
    if (run.approval !== 'none')
      for (const { runId, payload } of view.requests) {
        const asking = runViewOf(view, runId);
        if (asking?.rootId !== run.id) continue;
        const ask = requestAsk(payload);
        return asking.id === run.id ? ask : `${asking.label}: ${ask}`;
      }
    const notice = runNoticeText(run);
    if (notice !== null || !isAtWork(run)) return notice;
    const agents: string[] = [];
    for (const { identity, label } of desktopChildren(view, run))
      if (identity.kind === 'agent') agents.push(label);
    if (!agents.length) return '';
    const named =
      agents.length > AGENTS_NAMED
        ? [
            ...agents.slice(0, AGENTS_NAMED - 1),
            `${agents.length - AGENTS_NAMED + 1} more`,
          ]
        : agents;
    return `${nestedCountsLabel({ agent: agents.length, process: 0, script: 0 })}: ${formatWordList(named, 'and')}`;
  }

  private renderRow(run: RunView): TemplateResult {
    const section = taskSection(run);
    const status =
      section === 'recent' ? runStatus(run) : RUN_SECTIONS[section];
    const quiet = status.tone === 'neutral';
    const state = this.stateLine(run);
    const line = state ?? this.latestReply(run);
    // The answer is shown as it reads in the conversation, its formulas set.
    // The row is one button, so nothing inside the line takes focus.
    return html`<div class="row tone-${status.tone}">
      <span
        class="mark"
        role=${quiet ? 'none' : 'img'}
        aria-label=${quiet ? nothing : status.word}
        >${quiet ? nothing : statusMark(status)}</span
      >
      <button
        type="button"
        class="title"
        data-run=${run.id}
        aria-description=${line || nothing}
        @click=${() => this.dispatchEvent(SessionUiEvents.openTask(run.id))}
      >
        ${run.title}
      </button>
      ${relativeTimestamp(
        run.lastTimestamp,
        ageOf(run.lastTimestamp, this.ticker.now),
        'time',
        'compact',
      )}
      ${
        line
          ? html`<div
              class="line"
              inert
              @project-image=${(
                event: HTMLElementEventMap['project-image'],
              ) => {
                event.detail.runId = run.id;
              }}
            >
              ${state ?? guard([line], () => unsafeHTML(renderMarkdownHtml(line)))}
            </div>`
          : nothing
      }
    </div>`;
  }

  override render(): TemplateResult {
    const { now } = this.ticker;
    let finished = 0;
    const listed = topRuns(this.view)
      .toSorted(compareTasks)
      .filter(
        (run) => taskSection(run) !== 'recent' || ++finished <= RECENT_SHOWN,
      );
    const groups = Map.groupBy(listed, (run) => taskHeading(run, now));
    return html`${repeat(
      groups,
      ([heading]) => heading,
      ([heading, runs]) =>
        html`<section aria-label=${heading}>
          <h2>${heading}</h2>
          ${repeat(
            runs,
            (run) => run.id,
            (run) => this.renderRow(run),
          )}
        </section>`,
    )}`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'project-overview': ProjectOverview;
  }
}
