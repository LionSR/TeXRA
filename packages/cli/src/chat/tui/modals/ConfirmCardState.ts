import stringWidth from 'string-width';
import { FACT_SEPARATOR } from '@texra-ai/worldline/schemas';
import { type ReturnKeyInput } from '@cli/tui/inputKeys';
import { BACK_HINT, keyHintsText, type KeyHint } from '@cli/tui/ui/KeyHints';
import { borderedPanelContentWidth } from '@cli/tui/ui/BorderedPanel';
import { loadingFrameAt } from '@cli/tui/ui/LoadingIndicator';
import { firstFittingCandidate } from '@cli/runtime/terminal/terminalText';
import { HOLLOW_DOT, STATUS_DOT } from '@cli/tui/ui/glyphs';
import {
  APPROVE_SESSION_ACTION,
  declineDecision,
  REQUEST_ACTIONS,
  type RunDecision,
} from '@texra/shared/session/surfaceDecision';
import { runGrantCliAction } from '@ui/copy/delegationApproval';
import {
  requestDeclineLabel,
  requestPrimaryLabel,
} from '@ui/copy/requestCards';
import type { ApprovalBypassKind } from '@texra-ai/worldline/schemas';

const APPROVAL_PULSE_FRAMES = [STATUS_DOT, HOLLOW_DOT] as const;

/** The request kinds a card answers: those with a `y` answer. */
type ConfirmCardKind = {
  [
    K in keyof typeof REQUEST_ACTIONS
  ]: 'y' extends keyof (typeof REQUEST_ACTIONS)[K] ? K : never;
}[keyof typeof REQUEST_ACTIONS];

type ConfirmCardKey = Pick<ReturnKeyInput, 'escape' | 'ctrl' | 'meta'>;

/** A card's key hint, with the shorter action a narrow card shows in its
 *  place; without one the action is already short. */
interface ConfirmCardHint extends KeyHint {
  readonly compact?: string;
}

/** One key of a card's keymap: its hint and what pressing it answers.
 *  `'feedback'` opens the rejection note instead of deciding. */
export interface ConfirmCardKeyRow extends ConfirmCardHint {
  readonly decision: RunDecision | 'feedback';
}

export interface ConfirmCardHintOptions<
  Extra extends ConfirmCardHint = ConfirmCardHint,
> {
  /** The request kind answered: what `y`, `n` and Esc send is its row of
   *  `REQUEST_ACTIONS`. A kind that declines with a note opens the note on
   *  `n`; one that stops the task stops it at once. Its words are the
   *  kind's on every host (`@ui/copy/requestCards`). */
  readonly kind: ConfirmCardKind;
  /** The run grant the `a` row turns on (`offeredGrant`); none where the
   *  request offers none. */
  readonly grant?: ApprovalBypassKind | null;
  readonly extraActions?: readonly Extra[];
}

interface ConfirmCardHintWidthOptions extends ConfirmCardHintOptions {
  readonly maxColumns: number;
}

interface ConfirmCardCompactHintLayoutOptions extends ConfirmCardHintOptions {
  readonly title: string;
  readonly columns: number;
}

interface ConfirmCardCompactHintLayout {
  /** Whether the hints take their own row under the title. */
  readonly stacked: boolean;
  readonly hints: readonly KeyHint[];
}

/**
 * A pending approval always needs the user's eyes on it — prefix the title
 * with a 1 Hz solid/hollow blink off the shared clock, same pattern as
 * `LoadingIndicator` and the status bar's running marker, so the card is
 * harder to miss than a static line.
 */
export function confirmCardPulsedTitle(nowMs: number, title: string): string {
  return `${loadingFrameAt(nowMs, APPROVAL_PULSE_FRAMES)} ${title}`;
}

/**
 * The card's keymap in hint order, one row per letter key. Esc is not a row:
 * it always declines, and `confirmCardKeyHints` appends its hint last.
 */
export function confirmCardKeyRows<
  Extra extends ConfirmCardHint = ConfirmCardKeyRow,
>({
  kind,
  grant,
  extraActions = [],
}: ConfirmCardHintOptions<Extra>): (ConfirmCardKeyRow | Extra)[] {
  const feedback = takesNote(kind);
  const decline = declineAction(kind);
  return [
    {
      key: 'y',
      action: requestPrimaryLabel(kind).toLowerCase(),
      decision: REQUEST_ACTIONS[kind].y,
    },
    {
      key: 'n',
      action: feedback ? `${decline} & note` : decline,
      compact: decline,
      decision: feedback ? 'feedback' : declineDecision(kind),
    },
    ...(grant == null
      ? []
      : [
          {
            key: 'a',
            action: runGrantCliAction(grant).full,
            compact: runGrantCliAction(grant).compact,
            // A separate key on screen only: `runDecisionRequest` sends it
            // as a plain approve that grants the request's own session bypass.
            decision: { action: APPROVE_SESSION_ACTION },
          } as const,
        ]),
    ...extraActions,
  ];
}

/** Whether `kind` declines with a note the agent reads. */
function takesNote(kind: ConfirmCardKind): boolean {
  return REQUEST_ACTIONS[kind].n === 'reject';
}

/** The decline's word as a key hint reads it. */
function declineAction(kind: ConfirmCardKind): string {
  return requestDeclineLabel(kind).toLowerCase();
}

export function confirmCardKeyDecision(
  input: string,
  key: ConfirmCardKey,
  kind: ConfirmCardKind,
  rows: readonly ConfirmCardKeyRow[],
): ConfirmCardKeyRow['decision'] | undefined {
  if (key.escape) return declineDecision(kind);
  if (key.ctrl || key.meta) return undefined;
  const pressed = input.toLowerCase();
  return rows.find((row) => row.key.toLowerCase() === pressed)?.decision;
}

function confirmCardKeyHints(
  options: ConfirmCardHintOptions,
): ConfirmCardHint[] {
  return [
    ...confirmCardKeyRows(options),
    { key: 'Esc', action: declineAction(options.kind) },
  ];
}

export function confirmCardFeedbackHints(): KeyHint[] {
  return [{ key: 'Enter', action: 'send note' }, BACK_HINT];
}

function isCoreApprovalHint(hint: KeyHint): boolean {
  return hint.key === 'y' || hint.key === 'n' || hint.key === 'Esc';
}

export function confirmCardKeyHintsForWidth(
  options: ConfirmCardHintWidthOptions,
): KeyHint[] {
  const fullHints = confirmCardKeyHints(options);
  const compactHints = fullHints.map(({ key, action, compact }) => ({
    key,
    action: compact ?? action,
  }));
  const candidates: readonly KeyHint[][] = [
    fullHints,
    compactHints,
    // The one extra key a narrow card keeps: a card's own first action (its
    // narrowest grant, as the plan card's commands-only goal), else `a`.
    compactHints.filter(
      (hint) =>
        isCoreApprovalHint(hint) ||
        hint.key === (options.extraActions?.[0]?.key ?? 'a'),
    ),
    compactHints.filter(isCoreApprovalHint),
  ];
  return firstFittingCandidate({
    candidates,
    fallback: fullHints.slice(-1),
    maxColumns: options.maxColumns,
    measure: (hints) => stringWidth(keyHintsText(hints)),
  });
}

export function confirmCardCompactHintLayout({
  title,
  columns,
  ...options
}: ConfirmCardCompactHintLayoutOptions): ConfirmCardCompactHintLayout {
  const pulsedTitleColumns = stringWidth(confirmCardPulsedTitle(0, title));
  const inlineHints = confirmCardKeyHintsForWidth({
    ...options,
    maxColumns: Math.max(
      0,
      columns - pulsedTitleColumns - FACT_SEPARATOR.length,
    ),
  });
  const stackedHints = confirmCardKeyHintsForWidth({
    ...options,
    maxColumns: columns,
  });
  const stacked =
    inlineHints.some((hint) => hint.key === 'Esc') &&
    stackedHints.length > inlineHints.length;
  return { stacked, hints: stacked ? stackedHints : inlineHints };
}

/** The most rows a card is given and still lays out compact: its title and
 *  key hints on one row, no border, a body with no margins or scroll hints.
 *  The question card lays out on its own and turns compact one row later
 *  (`COMPACT_USER_QUESTION_MAX_ROWS` in `UserQuestion.tsx`). */
const COMPACT_CONFIRM_CARD_MAX_ROWS = 9;

/** Physical room for text and shortcuts. The minimum width used to wrap
 *  long text cannot give a narrow terminal more visible columns. */
export function confirmCardLayout(availableRows: number, columns: number) {
  const compact =
    availableRows > 0 && availableRows <= COMPACT_CONFIRM_CARD_MAX_ROWS;
  return {
    compact,
    visibleWidth: compact ? columns : borderedPanelContentWidth(columns),
  };
}

export function confirmCardCompactChromeRows(
  options: ConfirmCardCompactHintLayoutOptions,
): number {
  return confirmCardCompactHintLayout(options).stacked ? 2 : 1;
}
