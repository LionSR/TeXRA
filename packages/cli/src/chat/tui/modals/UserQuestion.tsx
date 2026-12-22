import { Number as Num } from 'effect';
import { useMemo, useState } from 'react';
import { Box, Text, useWindowSize } from 'ink';
import stringWidth from 'string-width';

import { wrapAnsiToWidth } from '@cli/tui/ansiWrap';
import {
  hiddenRowsText,
  previousRowsText,
  selectVisibleInlineOverflowText,
} from '@cli/tui/overflowText';
import {
  BorderedPanel,
  borderedPanelChromeRows,
  borderedPanelContentWidth,
} from '@cli/tui/ui/BorderedPanel';
import { KeyHints, type KeyHint, NAVIGATE_HINT } from '@cli/tui/ui/KeyHints';
import { Select, selectHotkeyRangeLabel } from '@cli/tui/ui/Select';
import { clampModalWidth } from '@cli/tui/ui/theme';
import { clipToWidth } from '@cli/runtime/terminal/terminalText';
import { numberedQuestionText } from '@cli/runtime/approval/approvalSummaries';

import {
  typedUserQuestionEntry,
  userQuestionDecision,
  type UserQuestionEntry,
} from '@texra/shared/session/userQuestionAnswer';
import { PromptInput } from '../input/TextInput';
import { REQUEST_CARD_COLOR, type RequestCardProps } from './ConfirmCard';
import type {
  UserQuestionRequest,
  UserQuestionPrompt,
} from '@texra-ai/worldline/schemas';
import { DETAIL_SEPARATOR } from '@texra-ai/worldline/schemas';
import { useScrollableOffset } from '../state/useScrollableOffset';

interface UserQuestionPromptLine {
  /** Drawn dim: the context and the markers of rows cut from it, not the
   *  question itself. */
  readonly dim: boolean;
  readonly text: string;
}

const COMPACT_USER_QUESTION_MAX_ROWS = 10;
/** The blank row a spacious card draws above the prompt and above the
 *  controls. */
const SECTION_MARGIN_ROWS = 1;
/** Rows a spacious card keeps for the prompt beside its controls. */
const MIN_PROMPT_ROWS = 2;

type UserQuestionOption = UserQuestionPrompt['options'][number];

function wrappedUserQuestionPromptLines({
  dim,
  text,
  width,
}: {
  readonly dim: boolean;
  readonly text: string;
  readonly width: number;
}): UserQuestionPromptLine[] {
  return wrapAnsiToWidth(text, width)
    .split('\n')
    .map((wrapped): UserQuestionPromptLine => ({ dim, text: wrapped }));
}

function userQuestionInlineClipIndicator({
  hiddenRows,
  line,
  width,
}: {
  readonly hiddenRows: number;
  readonly line: UserQuestionPromptLine;
  readonly width: number;
}): UserQuestionPromptLine {
  const prefix = `${hiddenRowsText(hiddenRows)} - `;
  const clippedPrefix = clipToWidth(prefix, width);
  const remainingWidth = width - stringWidth(clippedPrefix);
  if (remainingWidth <= 0) return { dim: true, text: clippedPrefix };
  return {
    ...line,
    text: `${clippedPrefix}${clipToWidth(line.text, remainingWidth)}`,
  };
}

const SKIP_HINT: KeyHint = { key: 'Esc', action: 'skip' };

function isCompactUserQuestionRows(availableRows: number): boolean {
  return availableRows <= COMPACT_USER_QUESTION_MAX_ROWS;
}

/** Rows the card draws besides the prompt and the controls: the panel's
 *  border, one-row title and key-hint footer, which a compact card draws
 *  with no margins. */
function userQuestionChromeRows(availableRows: number): number {
  return isCompactUserQuestionRows(availableRows)
    ? borderedPanelChromeRows(1, 0) + 1
    : borderedPanelChromeRows(1) + 1 + 2 * SECTION_MARGIN_ROWS;
}

function userQuestionChoiceRowsBudget({
  availableRows,
  optionCount,
}: {
  readonly availableRows: number;
  readonly optionCount: number;
}): number {
  if (optionCount <= 0) return 0;
  const answerRows = Math.max(
    0,
    availableRows - userQuestionChromeRows(availableRows),
  );
  const maxRows = isCompactUserQuestionRows(availableRows)
    ? Math.min(1, answerRows)
    : Math.max(0, answerRows - MIN_PROMPT_ROWS);
  return Math.min(optionCount, maxRows);
}

function userQuestionFreeTextOptionRowsBudget({
  availableRows,
  optionCount,
}: {
  readonly availableRows: number;
  readonly optionCount: number;
}): number {
  if (optionCount <= 0) return 0;
  // Each option shown takes its own row, beside the rows the controls take
  // once any is shown and the prompt's minimum.
  return Num.clamp(
    availableRows -
      userQuestionChromeRows(availableRows) -
      MIN_PROMPT_ROWS -
      (userQuestionFreeTextControlRows(1) - 1),
    { minimum: 0, maximum: optionCount },
  );
}

/** The free-text controls: the options shown, a blank row under them, and
 *  the one-row input. */
function userQuestionFreeTextControlRows(optionRows: number): number {
  return optionRows + (optionRows > 0 ? 1 : 0) + 1;
}

function userQuestionPromptRowsBudget({
  availableRows,
  controlRows,
}: {
  readonly availableRows: number;
  readonly controlRows: number;
}): number {
  return Math.max(
    0,
    availableRows - userQuestionChromeRows(availableRows) - controlRows,
  );
}

function userQuestionFreeTextSuggestionLine({
  option,
  optionIndex,
  overflowText,
  width,
}: {
  readonly option: UserQuestionOption;
  readonly optionIndex: number;
  readonly overflowText?: string;
  readonly width: number;
}): string {
  const prefix = `${optionIndex + 1}. ${option.label}`;
  if (overflowText) {
    const suffix = `${DETAIL_SEPARATOR}${overflowText}`;
    const prefixWidth = width - stringWidth(suffix);
    if (prefixWidth <= 0) return clipToWidth(suffix, width);
    return `${clipToWidth(prefix, prefixWidth).trimEnd()}${suffix}`;
  }
  const suffix = option.description
    ? `${DETAIL_SEPARATOR}${option.description}`
    : '';
  return clipToWidth(`${prefix}${suffix}`, width);
}

function boundedUserQuestionPromptLines({
  context,
  maxDisplayLines,
  question,
  width,
}: {
  readonly context: string | undefined;
  readonly maxDisplayLines: number;
  readonly question: string;
  readonly width: number;
}): readonly UserQuestionPromptLine[] {
  if (maxDisplayLines <= 0) return [];
  const contextLines = context
    ? wrappedUserQuestionPromptLines({
        dim: true,
        text: context,
        width,
      })
    : [];
  const questionLines = wrappedUserQuestionPromptLines({
    dim: false,
    text: question,
    width,
  });
  const lines = [...contextLines, ...questionLines];
  if (lines.length <= maxDisplayLines) return lines;

  if (questionLines.length >= maxDisplayLines) {
    const visibleQuestionLines = questionLines.slice(0, maxDisplayLines);
    const hiddenRows = lines.length - maxDisplayLines;
    return [
      userQuestionInlineClipIndicator({
        hiddenRows,
        line: visibleQuestionLines[0],
        width,
      }),
      ...visibleQuestionLines.slice(1),
    ];
  }

  const availableContextRows = maxDisplayLines - questionLines.length;
  const visibleContextLines =
    availableContextRows === 1
      ? []
      : contextLines.slice(-(availableContextRows - 1));
  const hiddenBefore = contextLines.length - visibleContextLines.length;
  return [
    ...(hiddenBefore > 0
      ? [{ dim: true, text: previousRowsText(hiddenBefore) }]
      : []),
    ...visibleContextLines,
    ...questionLines,
  ];
}

interface QuestionVariantProps {
  readonly availableRows: number;
  readonly payload: UserQuestionRequest;
  readonly question: UserQuestionPrompt;
  readonly index: number;
  readonly onSubmit: (entry: UserQuestionEntry) => void;
  readonly onCancel: () => void;
}

interface QuestionShellProps extends Omit<
  QuestionVariantProps,
  'onSubmit' | 'onCancel'
> {
  readonly controlRows: number;
  readonly children: React.ReactNode;
  readonly hints: readonly KeyHint[];
}

function QuestionShell(props: QuestionShellProps): React.JSX.Element {
  const { columns } = useWindowSize();
  const compact = isCompactUserQuestionRows(props.availableRows);
  const contentWidth = clampModalWidth(borderedPanelContentWidth(columns));
  const promptRows = userQuestionPromptRowsBudget({
    availableRows: props.availableRows,
    controlRows: props.controlRows,
  });
  const questionText = numberedQuestionText(
    props.question,
    props.index,
    props.payload.questions.length,
  );
  const promptLines = useMemo(
    () =>
      boundedUserQuestionPromptLines({
        context: props.payload.context,
        maxDisplayLines: promptRows,
        question: questionText,
        width: contentWidth,
      }),
    [contentWidth, promptRows, props.payload.context, questionText],
  );
  return (
    <BorderedPanel
      borderStyle="double"
      color={REQUEST_CARD_COLOR}
      width={columns}
      // The question's own chip, as the other hosts show it: an agent's
      // question names its topic, the run's own question (did an interrupted
      // call run?) says so, and no heading claims the agent asked.
      title={props.question.header ?? 'Question'}
      footer={<KeyHints hints={props.hints} />}
      footerMarginTop={compact ? 0 : undefined}
    >
      <Box marginTop={compact ? 0 : SECTION_MARGIN_ROWS} flexDirection="column">
        {promptLines.map((line, lineIndex) => (
          <Text key={lineIndex} dimColor={line.dim}>
            {line.text || ' '}
          </Text>
        ))}
      </Box>
      <Box marginTop={compact ? 0 : SECTION_MARGIN_ROWS} flexDirection="column">
        {props.children}
      </Box>
    </BorderedPanel>
  );
}

/**
 * One choice picker for both single- and multi-select questions: `Select`
 * already models both through one props shape, so the only differences are
 * the hint wording and whether the selected set is carried.
 */
function ChoiceQuestion(props: QuestionVariantProps): React.JSX.Element {
  const [selected, setSelected] = useState<readonly string[]>([]);
  const multi = props.question.multiSelect;
  const options = props.question.options;
  const maxVisibleOptions = userQuestionChoiceRowsBudget({
    availableRows: props.availableRows,
    optionCount: options.length,
  });
  const selectedValues = useMemo(() => new Set(selected), [selected]);

  return (
    <QuestionShell
      availableRows={props.availableRows}
      controlRows={maxVisibleOptions}
      payload={props.payload}
      question={props.question}
      index={props.index}
      hints={[
        NAVIGATE_HINT,
        {
          key: selectHotkeyRangeLabel(options.length) ?? '1',
          action: multi ? 'toggle' : 'select now',
        },
        ...(multi ? [{ key: 'Space', action: 'toggle' }] : []),
        { key: 'Enter', action: multi ? 'submit' : 'select' },
        SKIP_HINT,
      ]}
    >
      <Select
        items={options.map((option) => ({
          value: option.label,
          label: option.label,
          description: option.description,
        }))}
        maxVisibleItems={maxVisibleOptions}
        multi={
          multi
            ? {
                selected: selectedValues,
                onToggle: (label) =>
                  setSelected((s) =>
                    s.includes(label)
                      ? s.filter((item) => item !== label)
                      : [...s, label],
                  ),
              }
            : undefined
        }
        onSelect={(label: string) =>
          props.onSubmit({ selected: multi ? selected : [label], text: '' })
        }
        onCancel={props.onCancel}
      />
    </QuestionShell>
  );
}

function FreeTextQuestion(props: QuestionVariantProps): React.JSX.Element {
  const { columns } = useWindowSize();
  const [answer, setAnswer] = useState('');
  const contentWidth = clampModalWidth(borderedPanelContentWidth(columns));
  const optionRows = userQuestionFreeTextOptionRowsBudget({
    availableRows: props.availableRows,
    optionCount: props.question.options.length,
  });
  // The arrows scroll the options a short terminal cannot show at once: the
  // answer is typed, so nothing is highlighted.
  const hiddenOptions = props.question.options.length - optionRows;
  const { scrollOffset, scrollable } = useScrollableOffset({
    // In an answer of several lines the arrows move the cursor.
    active: !answer.includes('\n'),
    maxScrollOffset: optionRows > 0 ? hiddenOptions : 0,
    pageRows: optionRows,
  });
  // A resize renders once before the hook clamps its offset.
  const firstOption = Math.min(scrollOffset, hiddenOptions);
  const visibleOptions = props.question.options.slice(
    firstOption,
    firstOption + optionRows,
  );
  const inlineOverflowText = selectVisibleInlineOverflowText({
    hiddenAfter: hiddenOptions - firstOption,
    hiddenBefore: firstOption,
    showOverflow: false,
    visibleItemCount: visibleOptions.length,
  });

  return (
    <QuestionShell
      availableRows={props.availableRows}
      controlRows={userQuestionFreeTextControlRows(optionRows)}
      payload={props.payload}
      question={props.question}
      index={props.index}
      hints={[
        ...(scrollable ? [{ key: '↑/↓', action: 'more options' }] : []),
        ...(props.question.multiSelect
          ? [{ key: '1,2', action: 'pick options' }]
          : []),
        { key: 'Enter', action: 'submit answer' },
        SKIP_HINT,
      ]}
    >
      <Box flexDirection="column">
        {visibleOptions.map((option, optionIndex) => (
          <Text key={option.label} dimColor wrap="truncate-end">
            {userQuestionFreeTextSuggestionLine({
              option,
              optionIndex: firstOption + optionIndex,
              overflowText:
                optionIndex === visibleOptions.length - 1
                  ? inlineOverflowText
                  : undefined,
              width: contentWidth,
            })}
          </Text>
        ))}
      </Box>
      <PromptInput
        marginTop={optionRows > 0 ? 1 : 0}
        width={contentWidth}
        value={answer}
        onChange={setAnswer}
        // Esc cancels; App clears a non-empty answer before applying its
        // usual Ctrl+C stop or exit behavior.
        onEscape={props.onCancel}
        onSubmit={(value) =>
          props.onSubmit(typedUserQuestionEntry(value, props.question))
        }
      />
    </QuestionShell>
  );
}

export function UserQuestion(
  props: RequestCardProps<UserQuestionRequest>,
): React.JSX.Element {
  const [index, setIndex] = useState(0);
  const [entries, setEntries] = useState<readonly UserQuestionEntry[]>([]);
  const { availableRows, onDecide, payload } = props;
  const { questions } = payload;
  const question = questions[index];

  function cancel(): void {
    onDecide({ action: 'skip' });
  }

  function submitAnswer(entry: UserQuestionEntry): void {
    const nextEntries = [...entries, entry];
    if (index + 1 >= questions.length) {
      onDecide(userQuestionDecision(questions, nextEntries));
      return;
    }
    setEntries(nextEntries);
    setIndex(index + 1);
  }

  if (!question) return <Text />;

  const variantProps: QuestionVariantProps = {
    availableRows,
    payload,
    question,
    index,
    onSubmit: submitAnswer,
    onCancel: cancel,
  };

  // A question that takes typed text is answered on one line, where numbers
  // pick the listed options: a multi-select one mixes both there.
  if (question.allowFreeText) {
    return <FreeTextQuestion key={index} {...variantProps} />;
  }
  // Both are keyed by question index: consecutive questions render one
  // element type, so without a key React would reuse the instance and carry
  // the previous question's typed line or toggled set into the next one.
  return <ChoiceQuestion key={index} {...variantProps} />;
}
