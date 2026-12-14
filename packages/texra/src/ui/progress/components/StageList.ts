/** Declarative stage list — renders stages, headers, and log entries inline. */

// Third-party imports
import { String as Str } from 'effect';
import {
  LitElement,
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { guard } from 'lit/directives/guard.js';
import { repeat } from 'lit/directives/repeat.js';

// Local imports - shared schemas
import {
  isWorking,
  formatCompactDuration,
  pluralize,
  runNoun,
} from '@texra-ai/worldline/schemas';
import {
  isScriptCall,
  scriptStages,
  transcriptTimeline,
  type ScriptStageView,
  type TimelineEntry,
  type TranscriptRow,
} from '@texra-ai/worldline/transcript';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { Surface } from '@texra/shared/session/surface';
import { stageStatus, TOOL_STATUS } from '@ui/copy/runStatus';
import { scriptStageSummary } from '@ui/copy/scriptStage';
import { toolRunFailed, toolRunSentence, workedFor } from '@ui/copy/toolRun';
import { designTokens } from '@ui/styles';

// Side-effect imports - register Web Awesome components
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

import { renderEmptyMessage } from '@ui/wa/emptyState';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { statusMark } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Local imports - transcript links
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { delegateKeyActivation, getComposedPathElement } from './composedPath';
import { FILE_LINK, fileLinkTarget } from '../formatters/htmlBuilders';

// Local imports - progress view styles
import { logStyles } from '../styles/logStyles';

// Local imports - formatters
import { formatLogEntry } from '../formatters';
import { TIME_OF_DAY } from '../formatters/timestampUtils';
import { dispatchDisclosureToggle } from './disclosureToggle';
import {
  groupToolRuns,
  turnLayout,
  type LayoutItem,
  type ToolRunItem,
  type WorkItem,
} from '../turnLayout';
import type { RunView, SessionView } from '@texra-ai/worldline/schemas';

// Local imports - sibling helpers
// Side-effect import: registers <terminal-output>, which the terminal-stream
// render path below instantiates.
import './TerminalOutput';
import './ScriptStage';

/** The timeline items shown at first, and how many more each reveal shows. */
const TIMELINE_ITEM_WINDOW = 120;
/** The same for the rows of one stage or work group. */
const STAGE_ROW_WINDOW = 400;
const WINDOW_TRIM_STEP = 40;

/**
 * How many of `count` items stay unrendered above a window of `size`: the
 * excess, in whole steps. Removing the oldest item each time one arrives
 * makes the browser restyle every item after it, tens of milliseconds per
 * arrival on a long conversation, so a window lets up to a step more
 * through and drops them together.
 */
function hiddenAbove(count: number, size: number): number {
  const excess = Math.max(0, count - size);
  return excess - (excess % WINDOW_TRIM_STEP);
}

const stageListStyles = css`
  /* Phase labels may come from workflow plans, so let long or untranslated
     values wrap instead of forcing the status and timestamp off-screen. */
  .stage-title {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }

  .stage-time {
    font-variant-numeric: tabular-nums;
  }
`;

/** One entry of the list: a row no stage holds, or a stage and its rows. */
type Entry = TimelineEntry<TranscriptRow>;
type StageEntry = Extract<Entry, { kind: 'stage' }>;

@customElement('stage-list')
class StageList extends LitElement {
  static override styles = [designTokens, ...logStyles, stageListStyles];

  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) view!: SessionView;
  @property({ attribute: false }) surface!: Surface;
  @property({ attribute: false }) tools!: HostSnapshot['tools'];

  private get rows() {
    return this.run.transcript.rows;
  }

  private get terminal(): boolean {
    return this.run.identity.kind === 'process';
  }

  /** The transcript laid out for render (`transcriptTimeline`, grouped by
   *  `turnLayout`), rebuilt when the transcript or the run changes. */
  private layout: LayoutItem[] = [];

  /** Number of recent top-level timeline entries rendered, before the
   *  step {@link hiddenAbove} lets through. */
  @state() private timelineItemWindow = TIMELINE_ITEM_WINDOW;

  /** Number of recent rows rendered for each stage. Reassigned
   *  (never mutated in place) so the reactive update cycle picks up changes. */
  @state() private stageRowWindows = new Map<string, number>();

  override willUpdate(changed: PropertyValues<this>): void {
    if (this.terminal || !changed.has('run')) return;
    const previous = changed.get('run');
    const { transcript, position } = this.run;
    // The last turn stays open while a run is working. Sibling updates
    // and changes to other run metadata leave this layout alone.
    if (previous?.transcript !== transcript || previous.position !== position)
      this.layout = turnLayout(
        transcriptTimeline(transcript),
        position === 'running',
      );
    if (previous && this.rows.length < previous.transcript.rows.length) {
      this.timelineItemWindow = TIMELINE_ITEM_WINDOW;
      this.stageRowWindows = new Map();
    }
  }

  private renderRevealButton(options: {
    hiddenCount: number;
    scope: string;
    kind: 'timeline' | 'rows';
    label: string;
  }): TemplateResult | typeof nothing {
    if (options.hiddenCount <= 0) return nothing;
    const step =
      options.kind === 'timeline' ? TIMELINE_ITEM_WINDOW : STAGE_ROW_WINDOW;
    const revealCount = Math.min(options.hiddenCount, step);
    const suffix = pluralize(revealCount, options.label);
    return html`
      <div class="log-reveal-row">
        ${renderLabeledActionButton({
          icon: 'chevron-up',
          text: `Show ${revealCount} older ${suffix}`,
          kind: 'secondary',
          onClick: (event) =>
            this.revealOlder(event, options.kind, options.scope),
        })}
      </div>
    `;
  }

  private renderRowEntries(
    rows: readonly TranscriptRow[],
    scope: string,
  ): TemplateResult {
    const hiddenCount = hiddenAbove(rows.length, this.rowWindow(scope));
    const visibleRows = hiddenCount > 0 ? rows.slice(hiddenCount) : rows;

    return html`${this.renderRevealButton({
      hiddenCount,
      scope,
      kind: 'rows',
      label: 'message',
    })}${repeat(
      visibleRows,
      (row) => row.id,
      (row) => this.renderLogEntry(row),
    )}`;
  }

  /**
   * Paint one transcript row, guarded against re-render while the row stays
   * the same object. A row is replaced (never patched) whenever its source
   * entry changes or its run is interrupted, so reference identity is the
   * freshness test. The host's tool display is no
   * part of the guard: it comes from the process's plugin list, is in the
   * first host snapshot before any row paints, and every host frame decodes
   * a fresh copy of the same record.
   */
  private renderLogEntry(row: TranscriptRow) {
    return guard([row], () => formatLogEntry(row, this.tools));
  }

  private revealOlder(
    event: Event,
    kind: 'timeline' | 'rows',
    scope: string,
  ): void {
    event.preventDefault();
    event.stopPropagation();
    if (kind === 'timeline') {
      this.timelineItemWindow += TIMELINE_ITEM_WINDOW;
    } else {
      this.stageRowWindows = new Map(this.stageRowWindows).set(
        scope,
        this.rowWindow(scope) + STAGE_ROW_WINDOW,
      );
    }
  }

  /** How many of `scope`'s newest rows show. */
  private rowWindow(scope: string): number {
    return this.stageRowWindows.get(scope) ?? STAGE_ROW_WINDOW;
  }

  private visibleLayoutItems(): LayoutItem[] {
    const hiddenCount = hiddenAbove(
      this.layout.length,
      this.timelineItemWindow,
    );
    return hiddenCount > 0 ? this.layout.slice(hiddenCount) : this.layout;
  }

  /** One item of the layout; the key names its kind, since a script's
   *  stage has its `script` card's id and a group has its first row's. */
  private renderItems(items: readonly LayoutItem[]): TemplateResult {
    // Only the stages in this window need call summaries. An active script
    // can follow many older ones behind closed work disclosures.
    const stages = items.filter((item) => item.kind === 'stage');
    const scripts =
      stages.length === 0
        ? undefined
        : new Map(
            scriptStages(
              {
                childIds: this.run.childIds,
                transcript: {
                  stages: stages.map((item) => item.stage),
                  rows: stages.flatMap((item) => item.rows),
                },
              },
              this.view,
            ).map((script) => [script.id, script]),
          );
    return html`${repeat(
      items,
      (item) =>
        item.kind === 'row'
          ? `row:${item.row.id}`
          : item.kind === 'stage'
            ? `stage:${item.stage.id}`
            : `${item.kind}:${item.id}`,
      (item) => {
        switch (item.kind) {
          case 'row':
            return this.renderLogEntry(item.row);
          case 'stage':
            return this.renderStage(item, scripts?.get(item.stage.id));
          case 'toolRun':
            return this.renderToolRun(item);
          case 'work':
            return this.renderWork(item);
        }
      },
    )}`;
  }

  /** A group the conversation folds: closed until the person opens it,
   *  and a closed one contributes no DOM for its content. */
  private renderFold(
    key: string,
    className: string,
    summary: TemplateResult,
    body: () => TemplateResult,
  ): TemplateResult {
    const open = this.disclosures?.get(key) === true;
    const onToggle = (event: Event) =>
      dispatchDisclosureToggle(this, event, this.run.id, key);
    return html`
      <wa-details
        appearance="plain"
        icon-placement="end"
        class="banner-details activity-row ${className}"
        ?open=${open}
        @wa-show=${onToggle}
        @wa-hide=${onToggle}
      >
        <div slot="summary" class="details-summary">${summary}</div>
        ${open ? body() : nothing}
      </wa-details>
    `;
  }

  /** Consecutive calls as one sentence, opening to their own lines. */
  private renderToolRun(run: ToolRunItem): TemplateResult {
    return this.renderFold(
      `tools:${run.id}`,
      'tool-run',
      html`${waIcon('list-check', { className: 'icon' })}
        <span class="label">${toolRunSentence(run.counts)}</span>
        ${
          run.failed > 0
            ? html`<span class="tool-run-failed tone-${TOOL_STATUS.failed.tone}"
                >${toolRunFailed(run.failed)}</span
              >`
            : nothing
        }`,
      // Bounded like a stage's rows: the recent ones first, the rest
      // behind the reveal control.
      () => this.renderRowEntries(run.rows, `tools:${run.id}`),
    );
  }

  /** A finished turn's work, behind the line that says how long it took. */
  private renderWork(work: WorkItem): TemplateResult {
    return this.renderFold(
      `work:${work.id}`,
      'work-fold',
      html`<span class="label">${workedFor(work.durationMs)}</span>`,
      () => {
        // Bounded like a stage's rows: a long turn opens on its recent
        // items, the rest behind the reveal control.
        const scope = `work:${work.id}`;
        const items = groupToolRuns(work.entries);
        const hiddenCount = hiddenAbove(items.length, this.rowWindow(scope));
        return html`${this.renderRevealButton({
          hiddenCount,
          scope,
          kind: 'rows',
          label: 'item',
        })}${this.renderItems(items.slice(hiddenCount))}`;
      },
    );
  }

  /** `RunSurface.disclosures` for this stream: true is expanded, false
   *  collapsed. Toggles go out as surface actions. */
  private get disclosures(): ReadonlyMap<string, boolean> | undefined {
    return this.surface.runs.get(this.run.id)?.disclosures;
  }

  /** Whether a stage is expanded; a stage with no entry is. */
  private isExpanded(stageId: string): boolean {
    return this.disclosures?.get(stageId) !== false;
  }

  /** A section's header: its status, title, start and duration. */
  private renderStageHeader(node: StageEntry): TemplateResult {
    const { stage } = node;
    const formattedStartTime = TIME_OF_DAY.format(new Date(stage.startTime));
    const durationText = stage.end
      ? formatCompactDuration(stage.end.at - stage.startTime)
      : '';

    const status = stageStatus(stage, this.run);
    return html`
      <span
        class="stage-status-icon tone-${status.tone}"
        role="img"
        aria-label=${status.word}
      >
        ${statusMark(status)}
      </span>
      <bdi class="stage-title">${stage.name}</bdi>
      <span class="stage-time">
        <span class="stage-start-time">
          ${waIcon('clock')}
          <span class="visually-hidden">Started at </span>
          <time datetime=${new Date(stage.startTime).toISOString()}
            >${formattedStartTime}</time
          >
        </span>
        ${
          durationText
            ? html`<span class="stage-duration"
                ><span class="visually-hidden">Duration </span
                >${durationText}</span
              >`
            : nothing
        }
      </span>
    `;
  }

  /** Rows of a stage, in transcript order. A script stage is its calls as
   *  the script-stage model reads them: a call that launched a child is
   *  that view's row, and any other call's own card is slotted in at its place
   *  in the list, so its disclosure opens its output where its row is. A
   *  row of the stage that is no call follows the list. */
  private renderStageBody(
    node: StageEntry,
    script: ScriptStageView,
  ): TemplateResult {
    // Keep every child (including its Review action) and the recent tool
    // cards. An older card needs neither a slot nor an empty list item.
    const children = new Set(
      script.calls
        .filter((call) => call.childRunId !== undefined)
        .map((call) => call.id),
    );
    const scope = `stage:${node.stage.id}`;
    const cardRows = node.rows.filter(
      (row) => isScriptCall(row) && !children.has(row.id),
    );
    const hiddenCount = Math.max(0, cardRows.length - this.rowWindow(scope));
    const visible = cardRows.slice(hiddenCount);
    let sections = script.sections;
    if (hiddenCount) {
      const slots = new Set(visible.map((row) => row.id));
      sections = sections.flatMap(({ title, calls }) => {
        const shown = calls.filter(
          (call) => call.childRunId !== undefined || slots.has(call.id),
        );
        return shown.length ? [{ title, calls: shown }] : [];
      });
    }
    return html`${this.renderRevealButton({
        hiddenCount,
        scope,
        kind: 'rows',
        label: 'call',
      })}<script-stage
        .summary=${scriptStageSummary(script)}
        .sections=${sections}
        .view=${this.view}
        .surface=${this.surface}
        >${repeat(
          visible,
          (row) => row.id,
          (row) =>
            html`<div slot=${row.id} class="script-call">
              ${this.renderLogEntry(row)}
            </div>`,
        )}</script-stage
      >${repeat(
        node.rows.filter((row) => !isScriptCall(row)),
        (row) => row.id,
        (row) => this.renderLogEntry(row),
      )}`;
  }

  /** Render a stage: a script stage as a plain container, its script-stage
   *  view heading it; any other as a collapsible section with a header. */
  private renderStage(
    node: StageEntry,
    script: ScriptStageView | undefined,
  ): TemplateResult {
    const { stage } = node;

    if (script)
      return html`
        <div class="stage stage-script">
          <div class="stage-content">${this.renderStageBody(node, script)}</div>
        </div>
      `;
    // Collapsed sections contribute zero DOM nodes for their content.
    const expanded = this.isExpanded(stage.id);
    // wa-show and wa-hide both: `dispatchDisclosureToggle` owns the bubble guard
    // and reads the direction from the event type.
    const onToggle = (event: Event) =>
      dispatchDisclosureToggle(this, event, this.run.id, stage.id);

    return html`
      <wa-details
        class="stage"
        ?open=${expanded}
        @wa-show=${onToggle}
        @wa-hide=${onToggle}
      >
        <div slot="summary" class="stage-header">
          ${this.renderStageHeader(node)}
        </div>
        <div class="stage-content">
          ${expanded ? this.renderRowEntries(node.rows, `stage:${stage.id}`) : nothing}
        </div>
      </wa-details>
    `;
  }

  /** A process stream's output: its plain log rows, in order, as one text. */
  private renderTerminalOutput(): TemplateResult {
    return html`<terminal-output
      fill
      .text=${guard([this.rows], () =>
        this.rows
          .map((row) => (row.kind === 'log' ? row.text.full : ''))
          .join(''),
      )}
    ></terminal-output>`;
  }

  private handleKeyEvent = (event: Event): void => {
    if (!(event instanceof KeyboardEvent)) return;
    delegateKeyActivation(event, `${FILE_LINK}, .latex-ref`, () =>
      this.activateLinkFromEvent(event),
    );
  };

  private activateLinkFromEvent(event: Event): void {
    const file = fileLinkTarget(event);
    if (file) {
      this.dispatchEvent(SessionUiEvents.host({ kind: 'openFile', ...file }));
      return;
    }
    const latexRef = getComposedPathElement(event, '.latex-ref', HTMLElement);
    if (latexRef?.dataset.label) {
      this.dispatchEvent(
        SessionUiEvents.host({
          kind: 'openLabel',
          label: latexRef.dataset.label,
        }),
      );
    }
  }

  override render(): TemplateResult {
    return html`
      <div
        class=${this.terminal ? 'log-container terminal' : 'log-container'}
        role=${this.terminal ? nothing : 'log'}
        aria-label=${this.terminal ? nothing : `Activity for ${this.run.label}`}
        aria-relevant=${this.terminal ? nothing : 'additions'}
        @click=${this.activateLinkFromEvent}
        @keydown=${this.handleKeyEvent}
      >
        ${
          this.terminal
            ? this.renderLogContent()
            : html`<div class="log-rows">${this.renderLogContent()}</div>`
        }
      </div>
    `;
  }

  private renderLogContent(): TemplateResult {
    // Pre-output placeholder, including terminal-mode (process-agent) runs:
    // with no output the terminal buffer is empty and would render a blank
    // pane, so show the same "Task is starting" / idle text instead.
    if (this.rows.length === 0 && this.run.transcript.stages.length === 0) {
      const active = isWorking(this.run);
      const noun = runNoun(this.run);
      return renderEmptyMessage(
        active
          ? `${Str.capitalize(noun)} is starting. Progress updates will appear here.`
          : `No log output for this ${noun} yet.`,
      );
    }

    if (this.terminal) {
      return this.renderTerminalOutput();
    }

    // The conversation's items in transcript order. Large runs render a
    // recent window first; older items remain in memory and can be revealed
    // from the top control.
    const visible = this.visibleLayoutItems();
    const hiddenCount = this.layout.length - visible.length;

    return html`
      ${this.renderRevealButton({
        hiddenCount,
        scope: 'timeline',
        kind: 'timeline',
        label: 'item',
      })}
      ${this.renderItems(visible)}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'stage-list': StageList;
  }
}
