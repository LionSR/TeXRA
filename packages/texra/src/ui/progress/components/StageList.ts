/** Declarative stage list — renders stages, headers, and log entries inline. */

// Third-party imports
import { SignalWatcher, watch, type Signal } from '@lit-labs/signals';
import { String as Str } from 'effect';
import {
  LitElement,
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { AsyncDirective, directive } from 'lit/async-directive.js';
import { customElement, property, query, state } from 'lit/decorators.js';
import { guard } from 'lit/directives/guard.js';
import { repeat } from 'lit/directives/repeat.js';

// Local imports - shared schemas
import {
  isWorking,
  formatCompactDuration,
  pluralize,
  runNoun,
  isInterrupted,
} from '@texra-ai/worldline/schemas';
import {
  isScriptCall,
  transcriptTail,
  scriptStages,
  type ScriptStageView,
  type TimelineEntry,
  type TranscriptRow,
} from '@texra-ai/worldline/transcript';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type {
  ConversationOrigin,
  SessionSurface,
} from '@ui/progress/sessionSurfaces';
import type { Surface } from '@texra/shared/session/surface';
import { stageStatus, TOOL_STATUS } from '@ui/copy/runStatus';
import { scriptStageSummary } from '@ui/copy/scriptStage';
import {
  filesChanged,
  toolRunFailed,
  toolRunSentence,
  workedFor,
} from '@ui/copy/toolRun';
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
import {
  buildFileLinkSpan,
  FILE_LINK,
  fileLinkTarget,
} from '../formatters/htmlBuilders';
import { renderOpenDiff } from '../formatters/logFormatters/toolFormatters/toolSections';
import { formatRunMessageTemplate } from '../formatters/logFormatters/messageFormatters';

// Local imports - progress view styles
import { logStyles } from '../styles/logStyles';

// Local imports - formatters
import { formatLogEntry } from '../formatters';
import { TIME_OF_DAY } from '../formatters/timestampUtils';
import { childrenChanged } from '../sessionProperties';
import { dispatchDisclosureToggle } from './disclosureToggle';
import {
  displayRow,
  groupToolRuns,
  isTurnStart,
  updateTurnLayout,
  type ChangesItem,
  type LayoutItem,
  type ToolRunItem,
  type WorkItem,
} from '../turnLayout';
import {
  runViewOf,
  transcriptOf,
  type RunView,
  type SessionListing,
  type SessionView,
  type TranscriptView,
} from '@texra-ai/worldline/schemas';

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

  /* The scroll back to the newest row eases, unless motion is reduced. */
  .log-container {
    scroll-behavior: smooth;
  }

  /* Centred over the end of the list; the host is its containing block. */
  .jump-latest {
    position: absolute;
    inset-block-end: var(--wa-space-s);
    inset-inline: 0;
    margin-inline: auto;
    inline-size: fit-content;
    z-index: var(--layer-sticky);
  }
`;

/** How far above the newest row, in pixels, the reader is away from it. */
const AWAY_FROM_LATEST = 160;

/** A group's disclosure key prefix, as the surface stores it, and the class
 *  its line is styled by. */
const GROUP_KEY = {
  work: 'work',
  toolRun: 'tools',
  changes: 'changes',
} as const;
const GROUP_CLASS = {
  work: 'work-fold',
  toolRun: 'tool-run',
  changes: 'tool-run',
} as const;

/** One entry of the list: a row no stage holds, or a stage and its rows. */
type Entry = TimelineEntry<TranscriptRow>;
type StageEntry = Extract<Entry, { kind: 'stage' }>;

/** An open row can receive text while the enclosing stage or disclosure
 * keeps its layout. Follow the list's updates only while the row is shown. */
class OpenRow extends AsyncDirective {
  private host!: StageList;
  private base!: TranscriptRow;
  private current!: TranscriptRow;

  render(host: StageList, row: TranscriptRow) {
    this.host = host;
    this.base = row;
    if (this.isConnected) host.addController(this);
    this.current = displayRow(row, host.tail.current);
    return formatLogEntry(this.current, host.tools);
  }

  hostUpdated() {
    const row = displayRow(this.base, this.host.tail.current);
    if (row === this.current) return;
    this.current = row;
    this.setValue(formatLogEntry(row, this.host.tools));
  }

  protected override disconnected() {
    this.host.removeController(this);
  }

  protected override reconnected() {
    this.host.addController(this);
  }
}

const openRow = directive(OpenRow);

@customElement('stage-list')
class StageList extends SignalWatcher(LitElement) {
  static override styles = [designTokens, ...logStyles, stageListStyles];

  @property({ attribute: false })
  readJobResult?: SessionSurface['readJobResult'];
  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) origin?: ConversationOrigin;
  @property({ attribute: false }) bot?: string;
  @property({ attribute: false }) snapshots!: Signal.State<SessionView | null>;
  @property({ attribute: false }) controls!: Surface['runs'];
  @property({ attribute: false }) tools!: HostSnapshot['tools'];

  private readonly empty: TranscriptView = {
    rows: [],
    stages: [],
    finalRows: 0,
  };
  private listing!: SessionListing;
  private scriptInputs?: symbol;
  private transcript = this.empty;
  private source = { base: this.empty, running: false, minimum: 0 };

  private get rows() {
    return this.transcript.rows;
  }

  private get terminal(): boolean {
    return this.run.identity.kind === 'process';
  }

  private readonly layout: LayoutItem[] = [];
  private hiddenItems = 0;
  tail = transcriptTail(this.empty);

  /** The top-level list (undefined) and each disclosure grow independently. */
  @state() private windows = new Map<string | undefined, number>();

  @query('.log-container') private scroller?: HTMLElement;

  /** The reader has scrolled up from the newest row. */
  @state() private away = false;

  // The list scrolls from its end, so its offset is zero there and negative
  // above it.
  private trackScroll = (): void => {
    this.away = (this.scroller?.scrollTop ?? 0) < -AWAY_FROM_LATEST;
  };

  private jumpToLatest = (): void => {
    if (this.scroller) this.scroller.scrollTop = 0;
  };

  protected override shouldUpdate(changed: PropertyValues<this>): boolean {
    const snapshot = this.snapshots.get();
    // The parent supplies the run. Wait for it before pairing a new
    // transcript with the run's status, even on a disclosure change.
    if (!snapshot || runViewOf(snapshot.listing, this.run.id) !== this.run)
      return false;
    const previous = this.listing;
    const { listing } = snapshot;
    this.listing = listing;
    const transcript = transcriptOf(snapshot, this.run.id) ?? this.empty;
    // A change to the tree can remove a message's sender even when this
    // transcript has no children or script stages of its own.
    if (previous !== listing && childrenChanged(previous, listing, this.run.id))
      this.scriptInputs = Symbol();
    else if (!changed.size && transcript === this.transcript) return false;

    const before = this.source;
    const running = isWorking(this.run);
    this.transcript = transcript;
    this.tail = transcriptTail(transcript);
    const { base } = this.tail;
    if (base.rows.length < before.base.rows.length) this.windows = new Map();
    const size = this.windows.get(undefined) ?? TIMELINE_ITEM_WINDOW;
    const minimum = size + TIMELINE_ITEM_WINDOW + WINDOW_TRIM_STEP;
    this.source = { base, running, minimum };
    if (!this.terminal) {
      updateTurnLayout(this.layout, before, this.source);
      // Loading earlier turns changes the length at the front. Start
      // counting new arrivals from the requested number of visible items.
      const excess = Math.max(0, this.layout.length - size);
      const added = minimum === before.minimum ? excess - this.hiddenItems : 0;
      this.hiddenItems = excess - (Math.max(0, added) % WINDOW_TRIM_STEP);
      if (this.layout.length > 2 * minimum) {
        // Keep a full window before the last turn in case its work
        // collapses. If that turn alone fills the window, evict its
        // start too. The next regroup will read it from the transcript.
        const start = this.layout.findLastIndex(isTurnStart);
        const recent = this.layout.length - minimum;
        const drop = start < recent ? recent : start - minimum;
        this.layout.splice(0, drop);
        this.hiddenItems -= drop;
      }
    }
    return true;
  }

  /** Show the recent entries first. Script calls have an exact
   *  limit. Lists in transcript order drop their oldest rows in batches. */
  private window<T>(
    entries: readonly T[],
    scope: string | undefined,
    label: 'item' | 'message' | 'call',
  ): {
    readonly visible: readonly T[];
    readonly reveal: TemplateResult | typeof nothing;
  } {
    const step = scope === undefined ? TIMELINE_ITEM_WINDOW : STAGE_ROW_WINDOW;
    const size = this.windows.get(scope) ?? step;
    // Removing the oldest item on every arrival restyles every later item.
    const excess = Math.max(0, entries.length - size);
    const hidden =
      scope === undefined
        ? this.hiddenItems
        : label === 'call'
          ? excess
          : excess - (excess % WINDOW_TRIM_STEP);
    if (hidden === 0) return { visible: entries, reveal: nothing };
    const count = Math.min(hidden, step);
    return {
      visible: entries.slice(hidden),
      reveal: html`
        <div class="log-reveal-row">
          ${renderLabeledActionButton({
            icon: 'chevron-up',
            text: `Show ${count} older ${pluralize(count, label)}`,
            kind: 'secondary',
            onClick: (event) => {
              event.preventDefault();
              event.stopPropagation();
              this.windows = new Map(this.windows).set(
                scope,
                entries.length - hidden + count,
              );
            },
          })}
        </div>
      `,
    };
  }

  private renderRowEntries(
    rows: readonly TranscriptRow[],
    scope: string,
  ): TemplateResult {
    const { visible, reveal } = this.window(rows, scope, 'message');
    return html`${reveal}${repeat(
      visible,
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
    const read = this.readJobResult;
    if (row.kind === 'user' && row.sender?.kind === 'run') {
      const { sender } = row;
      const message = { id: row.id, text: row.text.full };
      const job = runViewOf(this.listing, sender.runId);
      if (!job || job.createdAt !== sender.createdAt)
        return guard([row, false], () =>
          formatRunMessageTemplate(message, sender),
        );
      if (read && job.identity.kind !== 'agent') {
        const { id, createdAt, identity } = job;
        // A script may also send instructions to an agent it starts.
        // Only a delivery to its parent can open the result.
        const delivered =
          job.parentId === this.run.id &&
          job.standing.kind === 'ended' &&
          (row.scriptDelivery || identity.kind === 'process');
        const preview = delivered && !job.resultPreview && job.latestLine;
        const historyId =
          delivered && job.resultPreview
            ? this.snapshots.get()?.historyId
            : undefined;
        return guard([row, read, historyId, preview], () =>
          formatRunMessageTemplate(
            message,
            sender,
            historyId
              ? () => {
                  const result = read({ runId: id, historyId, createdAt });
                  return html`<pre>${watch(result)}</pre>`;
                }
              : preview && !row.text.full.includes(preview)
                ? () => html`<pre>${preview}</pre>`
                : undefined,
          ),
        );
      }
      const historyId = this.snapshots.get()?.historyId;
      return guard(
        [
          row,
          historyId,
          job.label,
          job.title,
          this.run.label,
          this.run.title,
          this.bot,
        ],
        () =>
          formatRunMessageTemplate(
            message,
            sender,
            historyId
              ? {
                  from: job,
                  to: this.run,
                  opens: 'from',
                  historyId,
                  bot: this.bot,
                }
              : undefined,
          ),
      );
    }
    // A script's send is a row under its script, and keeps its card there.
    const sent = isScriptCall(row) ? undefined : this.renderSentMessage(row);
    if (sent) return sent;
    if (
      (row.kind === 'tool' && row.model.status === 'in_progress') ||
      ((row.kind === 'assistant' || row.kind === 'thinking') && row.streaming)
    ) {
      return guard([row], () => openRow(this, row));
    }
    const origin = row.kind === 'user' ? this.origin : undefined;
    return guard([row, origin], () => formatLogEntry(row, this.tools, origin));
  }

  /** A message this run sent, reading as it does where it arrived; undefined
   *  for any other row, and for a message that went nowhere or to a run since
   *  removed, which has only its tool card. */
  private renderSentMessage(row: TranscriptRow) {
    if (
      row.kind !== 'tool' ||
      row.model.sent === undefined ||
      row.model.status !== 'completed'
    )
      return undefined;
    const { to, text } = row.model.sent;
    const recipient = runViewOf(this.listing, to);
    const historyId = this.snapshots.get()?.historyId;
    if (!recipient || !historyId) return undefined;
    return guard(
      [
        row,
        historyId,
        recipient.label,
        recipient.title,
        this.run.label,
        this.run.title,
        this.bot,
      ],
      () =>
        formatRunMessageTemplate(
          { id: row.id, text },
          { kind: 'run', runId: this.run.id },
          {
            from: this.run,
            to: recipient,
            opens: 'to',
            historyId,
            bot: this.bot,
          },
        ),
    );
  }

  /** One item of the layout; the key names its kind, since a script's
   *  stage has its `script` card's id and a group has its first row's. */
  private renderItems(
    items: readonly LayoutItem[],
    scope: string | undefined,
  ): TemplateResult {
    const { visible, reveal } = this.window(items, scope, 'item');
    return html`${reveal}${repeat(
      visible,
      (item) =>
        item.kind === 'row'
          ? `row:${item.row.id}`
          : item.kind === 'stage'
            ? `stage:${item.stage.id}`
            : `${item.kind}:${item.id}`,
      (item) => {
        if (item.kind === 'row') return this.renderLogEntry(item.row);
        const script =
          item.kind === 'stage' || (item.kind === 'work' && item.hasStages);
        const controls = script ? this.controls : this.disclosures;
        return guard(
          [
            item,
            this.windows,
            controls,
            script && this.scriptInputs,
            script && isInterrupted(this.run),
          ],
          () =>
            item.kind === 'stage'
              ? this.renderStage(item)
              : this.renderGroup(item),
        );
      },
    )}`;
  }

  /** A closed group contributes only its summary to the DOM. */
  private renderGroup(
    group: ToolRunItem | WorkItem | ChangesItem,
  ): TemplateResult {
    const key = `${GROUP_KEY[group.kind]}:${group.id}`;
    const open = this.disclosures?.get(key) === true;
    const onToggle = (event: Event) =>
      dispatchDisclosureToggle(this, event, this.run.id, key);
    let summary: TemplateResult;
    let body: () => TemplateResult;
    switch (group.kind) {
      case 'work':
        summary = html`<span class="label"
          >${workedFor(group.durationMs)}</span
        >`;
        body = () => this.renderItems(groupToolRuns(group.entries), key);
        break;
      case 'toolRun':
        summary = html`${waIcon('list-check', { className: 'icon' })}
          <span class="label">${toolRunSentence(group.counts)}</span>
          ${
            group.failed > 0
              ? html`<span
                  class="tool-run-failed tone-${TOOL_STATUS.failed.tone}"
                  >${toolRunFailed(group.failed)}</span
                >`
              : nothing
          }`;
        body = () => this.renderRowEntries(group.rows, key);
        break;
      case 'changes':
        summary = html`<span class="label"
          >${filesChanged(group.files.length)}</span
        >`;
        // Each file opens as its edit rows do; its diff is every edit the
        // turn made to it, taken together.
        body = () =>
          html`${group.files.map(
            ({ path, edits }) =>
              html`<div class="tool-use-section">
                ${buildFileLinkSpan(path, path)}
                ${edits ? renderOpenDiff(path, edits) : nothing}
              </div>`,
          )}`;
        break;
    }
    return html`
      <wa-details
        appearance="plain"
        icon-placement="end"
        class="banner-details activity-row ${GROUP_CLASS[group.kind]}"
        ?open=${open}
        @wa-show=${onToggle}
        @wa-hide=${onToggle}
      >
        <div slot="summary" class="details-summary">${summary}</div>
        ${open ? body() : nothing}
      </wa-details>
    `;
  }

  /** `RunSurface.disclosures` for this stream: true is expanded, false
   *  collapsed. Toggles go out as surface actions. */
  private get disclosures(): ReadonlyMap<string, boolean> | undefined {
    return this.controls.get(this.run.id)?.disclosures;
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

  /** The stage's calls stay behind a collapsed disclosure, except that the
   *  messages it sent other agents stay in view. Once shown, each call is a
   *  one-line row from the shared model; calls with a destination open it. */
  private renderStageBody(
    node: StageEntry,
    script: ScriptStageView,
  ): TemplateResult {
    const linkedCalls = new Set(
      script.calls
        .filter(
          (call) =>
            call.child !== undefined &&
            (!this.readJobResult ||
              call.askingRunId !== undefined ||
              call.child.kind === 'agent'),
        )
        .map((call) => call.id),
    );
    const scope = `stage:${node.stage.id}`;
    const cardRows = node.rows.filter(
      (row) => isScriptCall(row) && !linkedCalls.has(row.id),
    );
    const { visible, reveal } = this.window(cardRows, scope, 'call');
    // On first expansion renderLogEntry starts following the call's live
    // output, which can change without a new stage or a new summary.
    const bodies = new Map<string, () => TemplateResult>();
    for (const row of visible)
      bodies.set(row.id, () => html`${this.renderLogEntry(row)}`);
    let sections = script.sections;
    if (visible.length < cardRows.length) {
      sections = sections.flatMap(({ title, calls }) => {
        const shown = calls.filter(
          (call) => linkedCalls.has(call.id) || bodies.has(call.id),
        );
        return shown.length ? [{ title, calls: shown }] : [];
      });
    }
    const expanded = this.disclosures?.get(node.stage.id) === true;
    const onToggle = (event: Event) =>
      dispatchDisclosureToggle(this, event, this.run.id, node.stage.id);
    return html`
      <wa-details
        appearance="plain"
        icon-placement="end"
        class="banner-details activity-row script-calls"
        ?open=${expanded}
        @wa-show=${onToggle}
        @wa-hide=${onToggle}
      >
        <div slot="summary" class="details-summary">
          <span class="label"
            >${script.calls.length}
            ${pluralize(script.calls.length, 'call')}</span
          >
        </div>
        ${
          expanded
            ? html`${reveal}<script-stage
                  .summary=${scriptStageSummary(script)}
                  .sections=${sections}
                  .bodies=${bodies}
                  .controls=${this.controls}
                ></script-stage>`
            : nothing
        }
      </wa-details>
      ${repeat(
        node.rows.filter(
          (row) => !isScriptCall(row) || row.model.sent !== undefined,
        ),
        (row) => row.id,
        (row) =>
          isScriptCall(row)
            ? this.renderSentMessage(row)
            : this.renderLogEntry(row),
      )}
    `;
  }

  /** Render a stage: a script stage as a plain container, its script-stage
   *  view heading it; any other as a collapsible section with a header. */
  private renderStage(node: StageEntry): TemplateResult {
    const { stage } = node;
    const [script] = scriptStages(
      {
        childIds: this.run.childIds,
        transcript: { stages: [stage], rows: node.rows },
      },
      this.listing,
    );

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
        @scroll=${this.terminal ? nothing : this.trackScroll}
      >
        ${
          this.terminal
            ? this.renderLogContent()
            : html`<div class="log-rows">${this.renderLogContent()}</div>`
        }
      </div>
      ${
        this.away && !this.terminal
          ? html`<div class="jump-latest">
              ${renderLabeledActionButton({
                icon: 'arrow-down',
                text: 'Newest',
                label: 'Scroll to the newest message',
                kind: 'secondary',
                onClick: this.jumpToLatest,
              })}
            </div>`
          : nothing
      }
    `;
  }

  private renderLogContent(): TemplateResult {
    // Pre-output placeholder, including terminal-mode (process-agent) runs:
    // with no output the terminal buffer is empty and would render a blank
    // pane, so show the same "Task is starting" / idle text instead.
    if (this.terminal ? this.rows.length === 0 : this.layout.length === 0) {
      const active = isWorking(this.run);
      const noun = runNoun(this.run);
      return renderEmptyMessage(
        active
          ? `${Str.capitalize(noun)} is starting. Progress updates will appear here.`
          : `No log output for this ${noun} yet.`,
      );
    }

    if (this.terminal)
      return html`<terminal-output fill .text=${this.rows}></terminal-output>`;

    return this.renderItems(this.layout, undefined);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'stage-list': StageList;
  }
}
