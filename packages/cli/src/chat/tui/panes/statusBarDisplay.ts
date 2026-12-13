import { absurd, Predicate } from 'effect';
import stringWidth from 'string-width';
import {
  runBypasses,
  type ContextStateData,
  type TokenUsageStats,
  type UsageRoute,
  formatCompactDuration,
  formatCompactTokenCount,
  formatCostUsd,
  formatResultCount,
} from '@texra-ai/worldline/schemas';
import { isWorking } from '@texra-ai/worldline/schemas';
import {
  keyHintsText,
  LEFT_RIGHT_KEYS,
  UP_DOWN_KEYS,
  type KeyHint,
} from '@cli/tui/ui/KeyHints';
import { STATUS_DIAMOND } from '@cli/tui/ui/glyphs';
import { loadingFrameAt } from '@cli/tui/ui/LoadingIndicator';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import {
  firstFittingCandidate,
  truncateSummaryToWidth,
} from '@cli/runtime/terminal/terminalText';
import type { PlanUsage } from '@texra/shared/model/subscriptionUsage';
import {
  contextGaugeTone,
  contextUsageText,
  roundedContextPercent,
} from '@ui/copy/contextGauge';
import { isPlanRoute } from '@ui/copy/modelAccess';
import { queuedMessagesCount } from '@ui/copy/queuedMessages';
import {
  limitingUsageWindow,
  planUsageName,
  subscriptionQuotaTone,
  subscriptionQuotaUsed,
} from '@ui/copy/subscriptionUsage';
import {
  RUN_GRANT_TONE,
  runStatus,
  sectionCountLabel,
  type RunTone,
} from '@ui/copy/runStatus';
import {
  AGENT_LIST,
  NESTED_AGENT,
  nestedCountsCompact,
  nestedCountsLabel,
  TASK_ACTIONS,
} from '@ui/copy/nestedRuns';
import { RUN_GRANT_COPY, RUN_GRANT_ORDER } from '@ui/copy/delegationApproval';

import { taskCostStatus } from '../sessionStatus';
import { type TransientNotice } from '../state/cliState';
import type {
  RequestKind,
  RunView,
  SessionView,
} from '@texra-ai/worldline/schemas';

/** What the pending-interaction count names: approvals, questions, or both. */
type ApprovalQueueStatusKind = 'approval' | 'question' | 'request';

function statusKindForApproval(
  kind: RequestKind,
): Exclude<ApprovalQueueStatusKind, 'request'> {
  switch (kind) {
    case 'userQuestion':
      return 'question';
    case 'bash':
    case 'toolEdit':
    case 'planApproval':
    case 'proposal':
    case 'retry':
    case 'pluginTrust':
      return 'approval';
    default:
      return absurd(kind);
  }
}

function approvalQueueStatusKind(
  kinds: Iterable<RequestKind>,
): ApprovalQueueStatusKind {
  let sawApproval = false;
  let sawQuestion = false;
  for (const kind of kinds) {
    const status = statusKindForApproval(kind);
    sawApproval ||= status === 'approval';
    sawQuestion ||= status === 'question';
    if (sawApproval && sawQuestion) return 'request';
  }
  return sawQuestion ? 'question' : 'approval';
}

const STATUS_BAR_HORIZONTAL_PADDING = 2;

type StatusBarColor = (typeof TONE_PAINT)[RunTone]['color'];
type CtrlCAction = 'exit' | 'stop' | 'stop root';

/**
 * How a segment yields when the row is narrower than the bar: a `drop`
 * segment is removed, a `truncate` one is shortened into the width the
 * segments above it leave, and a `keep` one stays whole or goes. Lower
 * priorities yield first.
 */
type StatusBarFitPolicy = 'drop' | 'truncate' | 'keep';

interface StatusBarSegment {
  readonly text: string;
  /** An explicit colour; without one, `dim` paints the terminal's dim. */
  readonly color?: StatusBarColor;
  readonly dim?: boolean;
  /** Set on a badge: its background. */
  readonly badgeColor?: StatusBarColor;
  /** Its row in `STATUS_BAR_SLOTS`: how and when it yields. */
  readonly slot: StatusBarSlot;
  /** Shorter replacement text tried (in priority order) before any segment
   *  yields when the bar overflows the terminal width. */
  readonly compactText?: string;
  /** Purely visual glyphs hidden from screen readers (`aria-hidden`). */
  readonly decorative?: boolean;
}

/**
 * What the status bar shows beyond the displayed run's own facts, which it
 * reads straight off the `RunView` (`buildStatusBarDisplay`'s `run`): the
 * turn clock, the session chrome, and which surface owns input.
 */
interface StatusBarChrome {
  /** The clock the running turn's elapsed time and spin frame are read at. */
  readonly now: number;
  readonly transientNotice: TransientNotice | undefined;
  /** The kinds of the requests waiting on the user, in queue order. */
  readonly approvalKinds: readonly RequestKind[];
  /** The active model and its effective reasoning level (matching the desktop
   *  composer chip), omitted when no model is known yet. */
  readonly modelChip?: { readonly label: string; readonly compact: string };
  readonly modelAccess: UsageRoute | undefined;
  /** The prospective subscription route could not be resolved. */
  readonly subscriptionProbeFailed: boolean;
  /** The usage of the plan serving this model, with the windows still
   *  running (`currentUsageWindows`). */
  readonly subscriptionQuota: PlanUsage | undefined;
  /** Terminal width in columns. */
  readonly width: number;
  /** The SIGINT handler's own predicate (`canStopRootRun`), so the Ctrl-C
   *  hint cannot disagree with what the key does. */
  readonly canStop: boolean;
  /** Which surface currently owns input and global chat shortcuts: a
   *  foreground surface (approval, detail, form, slash palette, reverse
   *  search; `foregroundInputActive`) or the persistent child list. Neither
   *  active means the normal chat shortcuts row (`shortcuts`) applies. */
  readonly foregroundInputActive: boolean;
  readonly childList: StatusBarChildListInput;
  /** Availability/labels for the normal chat shortcuts row, shown when
   *  neither the foreground surface nor `childList` owns input. */
  readonly shortcuts: StatusBarShortcutsInput;
}

interface StatusBarChildListInput {
  /** True while the persistent child list, rather than the input, owns keys. */
  readonly focused: boolean;
  readonly selectionKillable: boolean;
  readonly selectionResumable: boolean;
}

interface StatusBarShortcutsInput {
  /** True when slash commands and text entry are actionable in this view. */
  readonly chatInputAvailable: boolean;
  /** True when the persistent child list has a session row. */
  readonly childNavigationAvailable: boolean;
  readonly scriptAvailable: boolean;
}

interface StatusBarDisplay {
  readonly left: readonly StatusBarSegment[];
  /** The row under the status: the keys in reach, or the one line that
   *  replaces them (the command that resumes the task just left). */
  readonly bindings: readonly KeyHint[] | string;
}

// Own API keys are the default route, so only a subscription earns a segment.
// The bar names how the call is paid for, not which provider; the /login form
// and /status name the subscription itself.
function accessModeSegment(
  access: UsageRoute | undefined,
): StatusBarSegment | undefined {
  return isPlanRoute(access)
    ? {
        text: 'subscription',
        color: COLOR_HINT,
        compactText: 'sub',
        slot: 'accessMode',
      }
    : undefined;
}

function subscriptionQuotaSegment(
  usage: PlanUsage | undefined,
): StatusBarSegment | undefined {
  if (usage === undefined || 'unknown' in usage) return undefined;
  const limiting = limitingUsageWindow(usage.windows);
  if (!limiting) return undefined;
  const used = subscriptionQuotaUsed(limiting);
  const tone = subscriptionQuotaTone(limiting);
  return {
    text: `${planUsageName(usage)} ${used}`,
    compactText: used,
    ...(tone === undefined ? { dim: true } : { color: TONE_PAINT[tone].color }),
    slot: 'subscriptionQuota',
  };
}

// The gauge renders `RunView.context` — the run's own reading of the window it
// served the last response under, which is the only value that stays right
// across subscription caps and compaction. The `usage` fallback covers the
// pre-first-response window, where the run has reported no occupancy yet: show
// the input-token count bare rather than substituting a registry window the run
// may never have used.
function formatUsage(
  contextState: ContextStateData | undefined,
  usage: TokenUsageStats | undefined,
): StatusBarSegment | undefined {
  if (!contextState) {
    const reported = usage?.inputTokens ?? 0;
    if (reported <= 0) return undefined;
    return {
      text: formatCompactTokenCount(reported),
      dim: true,
      slot: 'usage',
    };
  }

  // Occupancy is the run's `contextTokens` (the last response's input plus
  // output, then an estimate of what was added since), carried in the wire
  // field named `inputTokens`.
  const tone = contextGaugeTone(contextState.utilizationPercent);
  return {
    slot: 'usage',
    text: contextUsageText(contextState),
    // Keep context visibility on narrow terminals: degrade to the bare
    // percentage instead of dropping the segment entirely.
    compactText: `${roundedContextPercent(contextState.utilizationPercent)}%`,
    // A window with room left stays dim: the bar calls attention only once
    // it is getting full, in its tone's colour.
    ...(tone === 'success' ? { dim: true } : { color: TONE_PAINT[tone].color }),
  };
}

// The task's total (`taskCostStatus`). A subscription that billed nothing
// already reads as `subscription`, so a zero total earns no segment.
function taskCostSegment(
  run: RunView | undefined,
  view: Pick<SessionView, 'runs'>,
): StatusBarSegment | undefined {
  const cost = taskCostStatus(view, run)?.total.cost ?? 0;
  if (cost <= 0) return undefined;
  return {
    text: formatCostUsd(cost),
    dim: true,
    slot: 'taskCost',
  };
}

// Each kind of segment's place in the fitting: lower priorities yield first
// when the left status group exceeds the row, each by its policy.
const STATUS_BAR_SLOTS = {
  // The task's total is also in `/status` and the exit summary: on a narrow
  // bar it gives way first.
  taskCost: { priority: 15, policy: 'drop' },
  activeSubagent: { priority: 20, policy: 'drop' },
  usage: { priority: 40, policy: 'drop' },
  queuedFollowUp: { priority: 50, policy: 'drop' },
  approvalDepth: { priority: 60, policy: 'drop' },
  rootActive: { priority: 65, policy: 'drop' },
  subscriptionQuota: { priority: 67, policy: 'drop' },
  modelChip: { priority: 68, policy: 'drop' },
  elapsed: { priority: 70, policy: 'drop' },
  accessMode: { priority: 72, policy: 'drop' },
  location: { priority: 74, policy: 'drop' },
  thinking: { priority: 75, policy: 'drop' },
  compacting: { priority: 80, policy: 'drop' },
  // A notice is the focal text: it takes whatever width the segments above
  // it leave.
  notice: { priority: 82, policy: 'truncate' },
  // Bypass badges announce active auto-approval: the one thing the bar must
  // not silently drop, so they go only when nothing below them is left.
  bypassBadge: { priority: 85, policy: 'keep' },
  // A notice must not hide the only indication that an active run is alive.
  liveness: { priority: 88, policy: 'keep' },
  // Exiting drops queued messages silently: the warning outlasts the rest.
  discardWarning: { priority: 95, policy: 'truncate' },
  // The diamond and the run's status word.
  chrome: { priority: 100, policy: 'keep' },
} as const satisfies Record<
  string,
  { readonly priority: number; readonly policy: StatusBarFitPolicy }
>;

type StatusBarSlot = keyof typeof STATUS_BAR_SLOTS;

function statusBarSegmentWidth(segment: StatusBarSegment): number {
  return stringWidth(segment.text) + (segment.badgeColor ? 2 : 0);
}

function statusBarSegmentsWidth(segments: readonly StatusBarSegment[]): number {
  return segments.reduce(
    (total, segment, index) =>
      total + statusBarSegmentWidth(segment) + (index === 0 ? 0 : 1),
    0,
  );
}

// Shared by every width-aware layout below: the row width minus the status
// bar's fixed horizontal padding.
function statusBarInnerWidth(width: number): number {
  return Math.max(0, width - STATUS_BAR_HORIZONTAL_PADDING);
}

/**
 * The left group fitted into the row. Every segment with a shorter form
 * takes it first, lowest priority first; then `drop` segments go, lowest
 * first; then the rest are given the row in priority order, highest first:
 * a `keep` segment whole or not at all, a `truncate` one shortened into what
 * is left. The segments keep their order on the row.
 */
function fitStatusBarLeftSegments(
  segments: readonly StatusBarSegment[],
  width: number,
): readonly StatusBarSegment[] {
  const innerWidth = statusBarInnerWidth(width);
  if (statusBarSegmentsWidth(segments) <= innerWidth) return segments;

  // Lowest priority first, the later of two equals first.
  const priority = (index: number) =>
    STATUS_BAR_SLOTS[segments[index].slot].priority;
  const policy = (segment: StatusBarSegment) =>
    STATUS_BAR_SLOTS[segment.slot].policy;
  const yieldOrder = [...segments.keys()].toSorted(
    (a, b) => priority(a) - priority(b) || b - a,
  );
  const fitted: Array<StatusBarSegment | undefined> = [...segments];
  const row = (): StatusBarSegment[] => fitted.filter(Predicate.isNotNullish);
  for (const index of yieldOrder) {
    const segment = segments[index];
    if (segment.compactText === undefined) continue;
    fitted[index] = { ...segment, text: segment.compactText };
    if (statusBarSegmentsWidth(row()) <= innerWidth) return row();
  }
  for (const index of yieldOrder) {
    if (policy(segments[index]) !== 'drop') continue;
    fitted[index] = undefined;
    if (statusBarSegmentsWidth(row()) <= innerWidth) return row();
  }

  const given: Array<StatusBarSegment | undefined> = segments.map(
    () => undefined,
  );
  for (const index of yieldOrder.toReversed()) {
    const segment = fitted[index];
    if (segment === undefined) continue;
    given[index] = segment;
    const over =
      statusBarSegmentsWidth(given.filter(Predicate.isNotNullish)) - innerWidth;
    if (over <= 0) continue;
    const room = stringWidth(segment.text) - over;
    given[index] =
      policy(segment) === 'truncate' && room > 0
        ? { ...segment, text: truncateSummaryToWidth(segment.text, room) }
        : undefined;
  }
  return given.filter(Predicate.isNotNullish);
}

// Bindings are the shared KeyHints vocabulary, so the status bar and modal
// footers read as one system.
// Every bindings row below is a widest-first `firstFittingCandidate` cascade.
// The chat row names keys only; commands are one `/` away in the palette and
// `/help`, so the bar never advertises individual slash commands.
function fittingKeyHints(
  candidates: readonly (readonly (KeyHint | undefined)[] | false | undefined)[],
  fallback: KeyHint,
  maxColumns: number,
): readonly KeyHint[] {
  return firstFittingCandidate({
    candidates: candidates.map(
      (candidate) => candidate && candidate.filter(Predicate.isNotUndefined),
    ),
    fallback: [fallback],
    maxColumns,
    measure: (hints) => stringWidth(keyHintsText(hints)),
  });
}

function statusBarKeyHints(
  run: RunView | undefined,
  {
    chatInputAvailable,
    childNavigationAvailable,
    scriptAvailable,
  }: StatusBarShortcutsInput,
  ctrlC: KeyHint,
  maxColumns: number,
): readonly KeyHint[] {
  // Bare Escape focuses the displayed run's immediate parent.
  const parentBack =
    run?.parentId != null
      ? { key: 'Esc', action: AGENT_LIST.parentAction }
      : undefined;
  const childList = childNavigationAvailable
    ? { key: 'Tab', action: AGENT_LIST.openAction }
    : undefined;
  const fullOutput = run?.transcript.rows.length
    ? { key: 'Ctrl-T', action: 'transcript' }
    : undefined;
  const script = scriptAvailable
    ? { key: 'Ctrl-O', action: 'script' }
    : undefined;
  const commands = chatInputAvailable
    ? { key: '/', action: 'commands' }
    : undefined;
  // While the run works a turn, Shift-Tab sends a message it reads only
  // once the turn ends.
  const hold =
    chatInputAvailable && run != null && isWorking(run)
      ? { key: 'Shift-Tab', action: 'send after turn' }
      : undefined;
  return fittingKeyHints(
    [
      hold && [
        parentBack,
        childList,
        fullOutput,
        script,
        hold,
        commands,
        ctrlC,
      ],
      [parentBack, childList, fullOutput, script, commands, ctrlC],
      [parentBack, childList, fullOutput, script, ctrlC],
      [parentBack, childList, fullOutput, ctrlC],
      [parentBack, childList, ctrlC],
      parentBack && [parentBack, ctrlC],
      // Past Ctrl-C's width, the one navigation key still beats it: Ctrl-C
      // works without being named, the way out of a child view does not.
      parentBack && [parentBack],
      childList && [childList],
    ],
    ctrlC,
    maxColumns,
  );
}

function childListKeyHints(
  { selectionKillable, selectionResumable }: StatusBarChildListInput,
  ctrlC: KeyHint,
  maxColumns: number,
): readonly KeyHint[] {
  const enter = {
    key: 'Enter',
    action: selectionResumable ? 'resume' : 'focus',
  };
  const expand = { key: LEFT_RIGHT_KEYS, action: 'collapse/expand' };
  const kill = selectionKillable ? { key: 'x', action: 'kill' } : undefined;
  const select = { key: UP_DOWN_KEYS, action: 'select' };
  const input = { key: 'Tab/Esc', action: 'input' };
  return fittingKeyHints(
    [
      [select, enter, expand, kill, input, ctrlC],
      selectionKillable && [select, kill, input, ctrlC],
      [enter, input, ctrlC],
      // The narrow row keeps the way back to input; Esc alone still fits.
      [enter, { key: 'Esc', action: 'input' }, ctrlC],
    ],
    ctrlC,
    maxColumns,
  );
}

// Which text occupies the bindings row is a priority order, not a single
// condition: a resumable exit confirmation always wins, then an actual
// foreground surface, then the child list, and only then normal chat shortcuts.
function resolveStatusBarBindings(
  run: RunView | undefined,
  input: StatusBarChrome,
  ctrlCAction: CtrlCAction,
): StatusBarDisplay['bindings'] {
  if (
    input.transientNotice?.kind === 'exit' &&
    input.transientNotice.resumeCommand
  ) {
    return `${TASK_ACTIONS.resumeHint} ${input.transientNotice.resumeCommand}`;
  }

  const maxColumns = statusBarInnerWidth(input.width);
  const ctrlC = { key: 'Ctrl-C', action: ctrlCAction };
  if (input.foregroundInputActive) {
    // The surface above prints its own keys, Esc included; only Ctrl-C,
    // which works over every surface, is the bar's to name.
    return [ctrlC];
  }
  if (input.childList.focused) {
    return childListKeyHints(input.childList, ctrlC, maxColumns);
  }
  return statusBarKeyHints(run, input.shortcuts, ctrlC, maxColumns);
}

/**
 * The bar for the displayed run, read straight off
 * its `RunView` and the view's runs, around the chrome the TUI supplies.
 */
export function buildStatusBarDisplay(
  run: RunView | undefined,
  view: Pick<SessionView, 'runs'>,
  input: StatusBarChrome,
): StatusBarDisplay {
  const { now, transientNotice: notice } = input;
  const active = run != null && isWorking(run);
  // A turn with no start time yet shows no clock and no spin frame.
  const startedAt = active ? (run.runStartedAt ?? undefined) : undefined;
  const ctrlCAction: CtrlCAction = !input.canStop
    ? 'exit'
    : run?.parentId
      ? 'stop root'
      : 'stop';
  const queuedCount = run?.queuedFollowUps.length ?? 0;
  const elapsed =
    startedAt === undefined
      ? undefined
      : formatCompactDuration(now - startedAt);

  // No run yet: the root keeps its status slot.
  const statusLabel = run ? runStatus(run).word : '-';
  const spinPrefix = startedAt === undefined ? '' : `${loadingFrameAt(now)} `;

  // Everything the displayed run started, directly or below, by kind, and
  // how many of them are live: the view's rollup, the count every surface
  // reads.
  const started = run?.rollup.kinds;
  const running = run?.rollup.running ?? 0;
  const bypasses = run === undefined ? undefined : runBypasses(view, run.id);
  const left = (
    [
      {
        text: STATUS_DIAMOND,
        color: COLOR_HINT,
        decorative: true,
        slot: 'chrome',
      },
      // A notice must not hide the only indication that an active run is
      // still alive. Keep that liveness compact so the notice remains the
      // focal text.
      notice === undefined
        ? { text: `${spinPrefix}${statusLabel}`, dim: true, slot: 'chrome' }
        : active
          ? {
              text: `${spinPrefix}${statusLabel}${elapsed === undefined ? '' : ` ${elapsed}`}`,
              compactText: elapsed === undefined ? 'run' : `run ${elapsed}`,
              dim: true,
              slot: 'liveness',
            }
          : undefined,
      notice === undefined && elapsed !== undefined
        ? { text: elapsed, dim: true, slot: 'elapsed' }
        : undefined,
      // Routine activity, not caution: these sit onscreen for whole turns,
      // and painting them yellow trains the eye to ignore the color that
      // also announces auto-approval bypasses and quota exhaustion.
      run?.compactingActive === true
        ? { text: 'compacting…', dim: true, slot: 'compacting' }
        : run?.thinkingActive === true
          ? { text: 'thinking…', dim: true, slot: 'thinking' }
          : undefined,
      notice === undefined
        ? undefined
        : {
            text: notice.text,
            color: TONE_PAINT.warning.color,
            slot: 'notice',
          },
      // Exiting drops queued messages silently: warn before the user
      // confirms with the second Ctrl-C.
      notice?.kind === 'exit' && queuedCount > 0
        ? {
            text: `${queuedMessagesCount(queuedCount)} will be discarded`,
            color: TONE_PAINT.danger.color,
            slot: 'discardWarning',
          }
        : undefined,
      ctrlCAction === 'stop root' && !active
        ? {
            text: 'root active',
            color: TONE_PAINT.warning.color,
            slot: 'rootActive',
          }
        : undefined,
      input.modelChip === undefined
        ? undefined
        : {
            text: input.modelChip.label,
            compactText: input.modelChip.compact,
            dim: true,
            slot: 'modelChip',
          },
      input.subscriptionProbeFailed
        ? {
            text: 'subscription status unavailable',
            compactText: 'sub unknown',
            color: TONE_PAINT.warning.color,
            slot: 'accessMode',
          }
        : accessModeSegment(input.modelAccess),
      subscriptionQuotaSegment(input.subscriptionQuota),
      // Nested-session location: on the root, the header already names the
      // conversation.
      run?.parentId == null
        ? undefined
        : { text: run.label, dim: true, slot: 'location' },
      formatUsage(run?.context ?? undefined, run?.usage),
      taskCostSegment(run, view),
      queuedCount > 0
        ? {
            text: queuedMessagesCount(queuedCount, 'narrow'),
            color: TONE_PAINT.warning.color,
            slot: 'queuedFollowUp',
          }
        : undefined,
      started !== undefined && nestedCountsLabel(started) !== ''
        ? {
            text: nestedCountsLabel(started),
            compactText: nestedCountsCompact(started),
            dim: true,
            slot: 'activeSubagent',
          }
        : undefined,
      running > 0
        ? {
            text: sectionCountLabel('running', String(running)),
            compactText: `${running} ${NESTED_AGENT.compactLiveSuffix}`,
            dim: true,
            slot: 'activeSubagent',
          }
        : undefined,
      input.approvalKinds.length > 0
        ? {
            text: formatResultCount(
              input.approvalKinds.length,
              approvalQueueStatusKind(input.approvalKinds),
            ),
            color: TONE_PAINT.warning.color,
            slot: 'approvalDepth',
          }
        : undefined,
      ...RUN_GRANT_ORDER.map((kind): StatusBarSegment | undefined =>
        bypasses?.[kind] === true
          ? {
              text: RUN_GRANT_COPY.label(kind),
              badgeColor: TONE_PAINT[RUN_GRANT_TONE].color,
              slot: 'bypassBadge',
            }
          : undefined,
      ),
    ] satisfies (StatusBarSegment | undefined)[]
  ).filter(Predicate.isNotNullish);
  const fittedLeft = fitStatusBarLeftSegments(left, input.width);

  return {
    left: fittedLeft,
    bindings: resolveStatusBarBindings(run, input, ctrlCAction),
  };
}
