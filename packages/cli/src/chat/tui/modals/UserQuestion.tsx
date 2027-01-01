import { Number as Num } from 'effect';
import { useContext, useMemo, useState } from 'react';
import { Box, Text, useInput, useWindowSize, type Key } from 'ink';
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
import {
  BACK_HINT,
  KeyHints,
  type KeyHint,
  NAVIGATE_HINT,
  UP_DOWN_KEYS,
} from '@cli/tui/ui/KeyHints';
import { Select, selectHotkeyRangeLabel } from '@cli/tui/ui/Select';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { TypingAhead, useTypingAhead } from '@cli/tui/typingPause';
import { clampModalWidth } from '@cli/tui/ui/theme';
import { clipToWidth } from '@cli/runtime/terminal/terminalText';

import {
  typedUserQuestionEntry,
  userQuestionDecision,
  type UserQuestionEntry,
} from '@texra/shared/session/userQuestionAnswer';
import { QUESTION_CARD } from '@ui/copy/requestCards';
import { WAITING_ON_USER } from '@ui/copy/runStatus';
import { PromptInput } from '../input/TextInput';
import type {
  RequestDecision,
  UserQuestionRequest,
  UserQuestionPrompt,
} from '@texra-ai/worldline/schemas';
import { DETAIL_SEPARATOR } from '@texra-ai/worldline/schemas';
import { useScrollableOffset } from '../state/useScrollableOffset';

/** The card's frame colour: the tone of the status a question puts its run
 *  in, "Waiting for input", as the web card wears. */
const CARD_COLOR = TONE_PAINT[WAITING_ON_USER.tone].color;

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

/** How every question is passed on, after its own keys: at once, or with a
 *  note. */
const SKIP_HINTS: readonly KeyHint[] = Object.freeze([
  Object.freeze({ key: 'Tab', action: 'note' }),
  Object.freeze({ key: 'Esc', action: 'skip' }),
]);

/** The keys of an open note. */
const NOTE_HINTS: readonly KeyHint[] = Object.freeze([
  Object.freeze({ key: 'Enter', action: 'send note' }),
  BACK_HINT,
]);

/** A question headed by its place among the request's (`2/3 `) when it has
 *  company. */
const numberedQuestionText = (
  { question }: UserQuestionPrompt,
  index: number,
  count: number,
): string => (count > 1 ? `${index + 1}/${count} ${question}` : question);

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
  readonly overflowText: string | undefined;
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

  const [firstLine, ...nextLines] = questionLines.slice(0, maxDisplayLines);
  if (firstLine && questionLines.length >= maxDisplayLines) {
    const hiddenRows = lines.length - maxDisplayLines;
    return [
      userQuestionInlineClipIndicator({
        hiddenRows,
        line: firstLine,
        width,
      }),
      ...nextLines,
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
  /** Pass on the whole request, with the note the agent reads. */
  readonly onSkip: (note?: string) => void;
}

interface QuestionShellProps extends Omit<QuestionVariantProps, 'onSubmit'> {
  readonly controlRows: number;
  readonly children: React.ReactNode;
  readonly hints: readonly KeyHint[];
}

function QuestionShell(props: QuestionShellProps): React.JSX.Element {
  const { columns } = useWindowSize();
  /** The note a skip sends, while the user writes one. */
  const [note, setNote] = useState<string>();
  const typingAhead = useContext(TypingAhead);
  useInput((_input, key) => key.tab && setNote(''), {
    isActive: note === undefined && !typingAhead,
  });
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
      color={CARD_COLOR}
      width={columns}
      // The question's own chip, as the other hosts show it: an agent's
      // question names its topic, the run's own question (did an interrupted
      // call run?) says so, and no heading claims the agent asked.
      title={props.question.header ?? 'Question'}
      footer={
        <KeyHints
          hints={
            note === undefined ? [...props.hints, ...SKIP_HINTS] : NOTE_HINTS
          }
        />
      }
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
        {note === undefined ? (
          props.children
        ) : (
          // One row, in the place of the controls.
          <PromptInput
            width={contentWidth}
            value={note}
            placeholder={QUESTION_CARD.notePrompt}
            onChange={setNote}
            onEscape={() => setNote(undefined)}
            onSubmit={(value) => props.onSkip(value.trim() || undefined)}
          />
        )}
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
  const digits = selectHotkeyRangeLabel(options.length) ?? '1';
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
      onSkip={props.onSkip}
      hints={[
        NAVIGATE_HINT,
        multi
          ? { key: `${digits}/Space`, action: 'toggle' }
          : { key: digits, action: 'select now' },
        { key: 'Enter', action: multi ? 'submit' : 'select' },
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
        onCancel={props.onSkip}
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
  const visibleOptions = props.question.options.slice(
    scrollOffset,
    scrollOffset + optionRows,
  );
  const inlineOverflowText = selectVisibleInlineOverflowText({
    hiddenAfter: hiddenOptions - scrollOffset,
    hiddenBefore: scrollOffset,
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
      onSkip={props.onSkip}
      hints={[
        ...(scrollable ? [{ key: UP_DOWN_KEYS, action: 'more options' }] : []),
        ...(props.question.multiSelect
          ? [{ key: '1,2', action: 'pick options' }]
          : []),
        { key: 'Enter', action: 'submit' },
      ]}
    >
      <Box flexDirection="column">
        {visibleOptions.map((option, optionIndex) => (
          <Text key={option.label} dimColor wrap="truncate-end">
            {userQuestionFreeTextSuggestionLine({
              option,
              optionIndex: scrollOffset + optionIndex,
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
        onEscape={props.onSkip}
        onSubmit={(value) =>
          props.onSubmit(typedUserQuestionEntry(value, props.question))
        }
      />
    </QuestionShell>
  );
}

interface UserQuestionProps {
  readonly availableRows: number;
  readonly payload: UserQuestionRequest;
  /** Land the user's decision on the request. */
  readonly onDecide: (decision: RequestDecision) => void;
}

/** One request's questions, asked in turn: the chat's queue and the
 *  attached-task view (`/tasks`) both show it, each with its own way of
 *  landing the decision. */
export function UserQuestion({
  onTypedAhead,
  ...props
}: UserQuestionProps & {
  /** Takes the keys typed before the user can have seen the request. */
  readonly onTypedAhead: (input: string, key: Key) => void;
}): React.JSX.Element {
  const ahead = useTypingAhead(onTypedAhead);
  return (
    <TypingAhead value={ahead}>
      <QuestionsInTurn {...props} />
    </TypingAhead>
  );
}

function QuestionsInTurn(props: UserQuestionProps): React.JSX.Element {
  const [index, setIndex] = useState(0);
  const [entries, setEntries] = useState<readonly UserQuestionEntry[]>([]);
  const { availableRows, onDecide, payload } = props;
  const { questions } = payload;
  const question = questions[index];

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
    onSkip: (note) => onDecide({ action: 'skip', feedback: note }),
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
