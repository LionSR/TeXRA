import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
} from 'react';
import { Box, Text, useInput, useWindowSize, type Key } from 'ink';
import { Effect, SubscriptionRef } from 'effect';

import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { attachClipboardImage } from '@cli/chat/tui/input/clipboardImage';
import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { isCtrlInput } from '@cli/tui/inputKeys';
import { BORDERED_PANEL_CHROME_COLUMNS } from '@cli/tui/ui/BorderedPanel';
import { COLOR_BORDER, COLOR_HINT } from '@cli/tui/ui/colors';
import { POINTER } from '@cli/tui/ui/glyphs';
import { ToneLine, toneLineText } from '@cli/tui/ui/ToneLine';
import {
  PROMPT_PREFIX_COLUMNS,
  TextInput,
  useTextInputLayout,
} from '../input/TextInput';
import {
  EMPTY_DRAFT,
  resolveDraft,
  type SubmittedDraft,
  withPastedImage,
  withPastedText,
  withText,
  type InputDraft,
} from '../input/draftAttachments';
import { useImagePastes } from '../input/imagePasteQueue';
import { ReverseSearch } from '../input/ReverseSearch';
import {
  appendSlashCommandEcho,
  openRegisteredCliSlashForm,
} from '../commands/slashForms';
import { SlashPalette, slashPaletteOwnsArrows } from '../commands/SlashPalette';
import {
  parseSlashInput,
  useSlashContext,
  type SlashCommand,
  type SlashPickIntent,
} from '../commands/slashRegistry';
import {
  inputBarContentRows,
  reverseSearchOpen as reverseSearchOpenSignal,
  setTransientNotice,
  rootRunId,
  slashPaletteOpen,
} from '../state/cliState';
import {
  earlierSuggestions,
  suggestedFollowUps,
} from '../state/sessionRunState';
import { useSignal } from '../state/useSignal';
import { useMountScope } from '../state/useMountScope';
import { useSubscriptionRef } from '../state/useSubscriptionRef';
import type { InputHistory } from '../history/inputHistory';
import { useChatProcess } from '../chatProcess';

export interface InputBarProps {
  /** The chat's draft: what the input shows, its chips' content and the
   *  activated skills. A message the session does not take comes back here. */
  readonly draft: SubscriptionRef.SubscriptionRef<InputDraft>;
  /** Called with the submitted draft only on real (non-paste) Enter, or on
   *  Shift-Tab with `holdUntil: 'turn'`. */
  readonly onSubmit: (message: SubmittedDraft, holdUntil?: 'turn') => void;
  /** Disable the input while an approval modal is owning the screen. */
  readonly disabled: boolean;
  /** Shown in place of the draft while the disabled input remains visible: a
   *  hint, or with a `tone` the failure that closed the input. */
  readonly disabledMessage:
    | { readonly text: string; readonly tone?: 'danger' | 'warning' }
    | undefined;
  /** Preserve component state while giving foreground panels the input rows. */
  readonly collapseWhenDisabled: boolean;
  /** Take the newest queued message back into the draft: ↑ in an empty
   *  input. False when none is waiting. */
  readonly onTakeBack: () => boolean;
  /** Persistent input history: what ↑/↓ and Ctrl-R read. */
  readonly history: InputHistory;
  /** Whether the input currently owns terminal keys. */
  readonly keyboardActive: boolean;
  /** Root-owned handle for draft-aware keyboard policy. */
  readonly controlRef: React.Ref<InputBarHandle>;
  /** Whether the root holds this typed key for itself (an `Esc 1..9` chord
   *  is pending): the draft drops it, and the root either spends it or hands
   *  it back through `appendInput`. */
  readonly holdsKeystroke: (input: string, key: Key) => boolean;
}

export interface InputBarHandle {
  readonly appendInput: (input: string) => void;
}

/** Show suggestions only while the whole draft is a slash name. */
function slashQuery(text: string): string | undefined {
  const parsed = parseSlashInput(text);
  return parsed && parsed.name.length + 1 === text.length
    ? parsed.name
    : undefined;
}

function slashSubmitText(
  current: string,
  commandName: string,
  typedName: string,
): string {
  const nameToReplace =
    typedName && current.startsWith(`/${typedName}`)
      ? typedName
      : parseSlashInput(current)?.name;
  if (!nameToReplace) return `/${commandName}`;
  const suffix = current.slice(nameToReplace.length + 1);
  const separator = /^\S/.test(suffix) ? ' ' : '';
  return `/${commandName}${separator}${suffix}`;
}

/** Cap visible rows so a long draft leaves room for the transcript. */
const INPUT_BAR_MAX_CONTENT_ROWS = 5;
/** The round border and paddingX, plus the pointer prompt `› `. Must match
 *  the rendered chrome exactly: telling the window a wider width than Ink
 *  actually gives the inner Text makes Ink re-wrap the windowed row and the
 *  overflow row gets clipped by the height-capped Box. */
const INPUT_BAR_DECORATION_COLUMNS =
  BORDERED_PANEL_CHROME_COLUMNS + PROMPT_PREFIX_COLUMNS;

export function InputBar(props: InputBarProps): React.JSX.Element {
  const {
    disabled,
    history,
    holdsKeystroke,
    keyboardActive,
    onSubmit,
    onTakeBack,
  } = props;
  const { roots, chat } = useChatProcess();
  const mount = useMountScope();
  const draftRef = props.draft;
  const value = useSubscriptionRef(mount, draftRef).text;
  const reverseSearchOpen = useSignal(reverseSearchOpenSignal);
  const conversationStarted = useSignal(rootRunId) !== undefined;
  const offersSteps = useSignal(suggestedFollowUps).length > 0;
  const { columns } = useWindowSize();
  const commands = useSlashContext().commands;
  // Reads and writes go to the ref at once, so a keystroke chunk handled
  // before the next render sees the one before it.
  const readDraft = useCallback(
    () => SubscriptionRef.getUnsafe(draftRef),
    [draftRef],
  );
  // Only the unsent draft owns its attachments. History entries are text,
  // even when one happens to spell the same label as the unsent draft.
  const historyBrowseRef = useRef<
    { index: number; savedDraft: InputDraft; applied: InputDraft } | undefined
  >(undefined);
  const writeDraft = useCallback(
    (next: InputDraft) => {
      historyBrowseRef.current = undefined;
      mount.sync(SubscriptionRef.set(draftRef, next));
    },
    [draftRef, mount],
  );
  const setValue = useCallback(
    (next: string) => writeDraft(withText(readDraft(), next)),
    [readDraft, writeDraft],
  );
  const replaceDraft = useCallback(
    (text: string) => {
      const next = { ...EMPTY_DRAFT, text, skills: readDraft().skills };
      writeDraft(next);
      return next;
    },
    [readDraft, writeDraft],
  );
  const browseHistory = useCallback(
    (direction: -1 | 1) => {
      const current = readDraft();
      const previous = historyBrowseRef.current;
      const browse = previous?.applied === current ? previous : undefined;
      // The draft sits between the history above it and, while it is empty,
      // the next steps to choose from, then the earlier ones, below it.
      const suggested =
        (browse?.savedDraft ?? current).text === ''
          ? [...suggestedFollowUps.get(), ...earlierSuggestions.get()]
          : [];
      if (!browse && direction === -1 && current.text === '' && onTakeBack())
        return;
      const own = history.length();
      const index = (browse?.index ?? own) + direction;
      if (index < 0 || index > own + suggested.length) return;
      const savedDraft = browse?.savedDraft ?? current;
      const entry =
        index < own ? history.at(index) : suggested[index - own - 1];
      if (entry === undefined) return writeDraft(savedDraft);
      const applied = replaceDraft(entry);
      historyBrowseRef.current = { index, savedDraft, applied };
    },
    [history, onTakeBack, readDraft, replaceDraft, writeDraft],
  );
  const imagePasteQueue = useImagePastes(mount);

  const clearDraft = useCallback(() => {
    imagePasteQueue.discardPending();
    setValue('');
  }, [imagePasteQueue, setValue]);
  const appendInput = useCallback(
    (input: string): void => setValue(`${readDraft().text}${input}`),
    [readDraft, setValue],
  );
  useImperativeHandle(props.controlRef, () => ({ appendInput }), [appendInput]);
  const replaceSlashTriggerInput = useCallback(
    (input: string, value: string, cursor: number) => {
      if (value === '/' && cursor === 1 && input.startsWith('/')) {
        return { value: '', cursor: 0 };
      }
      return undefined;
    },
    [],
  );
  const transformPaste = useCallback(
    (text: string): string => {
      const pasted = withPastedText(readDraft(), text);
      if (!pasted) return text;
      writeDraft(pasted.draft);
      return pasted.chip;
    },
    [readDraft, writeDraft],
  );
  const onImagePaste = useMemo(
    () => ({
      pastes: imagePasteQueue,
      hasImage: (reference: string) =>
        readDraft().attachments.get(reference)?.kind === 'image',
      probe: () =>
        Effect.map(attachClipboardImage(roots), (result): string | null => {
          if (!result.ok) {
            setTransientNotice(result.reason);
            return null;
          }
          const pasted = withPastedImage(readDraft(), result.path);
          writeDraft(pasted.draft);
          return pasted.chip;
        }),
      onError: (error: unknown) =>
        setTransientNotice(`Image paste failed: ${toErrorMessage(error)}`, {
          ttlMs: Number.POSITIVE_INFINITY,
        }),
    }),
    [imagePasteQueue, readDraft, roots, writeDraft],
  );

  // Listen for Ctrl-R *outside* the text input — Ink emits the keystroke
  // to every `useInput` consumer, and TextInput drops unhandled ctrl
  // chords so this handler still fires. `isActive` (rather than an internal
  // early-return) releases the stdin subscription entirely while a foreground
  // surface owns input, matching TextInput's `isActive: focus`.
  useInput(
    (input, key) => {
      if (isCtrlInput(input, key, 'r')) {
        reverseSearchOpenSignal.set(true);
      }
    },
    { isActive: !disabled && keyboardActive },
  );

  const handleSubmit = useCallback(
    (submitted: string, holdUntil?: 'turn') => {
      const { message, historyText } = resolveDraft(
        withText(readDraft(), submitted),
      );
      clearDraft();
      if (!message.line) return;
      // The chat's work, not the bar's: the entry is added even when a
      // foreground surface replaces the bar right after the submit. Storing
      // it never holds the submit; a failed store is reported as a notice.
      if (historyText && !commands.shouldRedact(historyText)) {
        chat.fork(history.push(historyText));
      }
      onSubmit(message, holdUntil);
    },
    [chat, clearDraft, commands, history, onSubmit, readDraft],
  );

  const acceptSlashCommand = useCallback(
    (cmd: SlashCommand, intent: SlashPickIntent, typedName: string): void => {
      if (cmd.formComponent) {
        const commandLine = slashSubmitText(
          readDraft().text,
          cmd.name,
          typedName,
        );
        // Structured forms own the screen — clear the input and let
        // the active-form signal mount the component (see App.tsx).
        clearDraft();
        openRegisteredCliSlashForm(cmd, () =>
          appendSlashCommandEcho(commands, commandLine),
        );
        return;
      }
      if (intent === 'submit') {
        imagePasteQueue.runWhenIdle(() => {
          handleSubmit(slashSubmitText(readDraft().text, cmd.name, typedName));
        });
        return;
      }
      replaceDraft(`/${cmd.name} `);
    },
    [
      clearDraft,
      commands,
      handleSubmit,
      imagePasteQueue,
      readDraft,
      replaceDraft,
    ],
  );

  const handleInputChunkSubmit = useCallback(
    (submitted: string) => {
      const query = slashQuery(submitted);
      if (query !== undefined) {
        // Batched chunks (e.g. a paste ending in a newline) never showed the
        // palette, so only auto-run prefix matches here — the substring/typo
        // fallbacks are palette-only, where the user previews the match.
        // Unmatched input falls through to the unknown-command suggestion.
        const chosen = commands.prefix(query)[0];
        if (chosen !== undefined) {
          acceptSlashCommand(chosen, 'submit', query);
          return;
        }
      }
      handleSubmit(submitted);
    },
    [acceptSlashCommand, commands, handleSubmit],
  );

  // Slash palette pops up while typing /…
  const query =
    keyboardActive && !disabled && !reverseSearchOpen
      ? slashQuery(value)
      : undefined;
  const matches = query === undefined ? [] : commands.match(query);
  const showPalette = query !== undefined && matches.length > 0;
  // The palette owns ↑/↓ only while it presents a real choice (2+ matches);
  // with a single match — e.g. a fully typed command name — the arrows keep
  // recalling input history.
  const paletteOwnsArrows = slashPaletteOwnsArrows(matches.length);

  useEffect(() => {
    // Auto-close the reverse-search overlay when the input is disabled —
    // an approval modal taking focus shouldn't trap the user in the
    // search prompt.
    if ((!keyboardActive || disabled) && reverseSearchOpen) {
      reverseSearchOpenSignal.set(false);
    }
  }, [disabled, keyboardActive, reverseSearchOpen]);

  // Surface palette visibility so the App-level Tab handler (session-list
  // focus) can stand down while the palette owns Tab for "accept selection".
  useEffect(() => {
    slashPaletteOpen.set(showPalette);
    return () => slashPaletteOpen.set(false);
  }, [showPalette]);

  // `reverseSearchOpen` is a chat-state signal (read via useSignal above)
  // that Ctrl-R and the search's handlers set, so only the unmount reset
  // needs an effect here.
  useEffect(() => () => reverseSearchOpenSignal.set(false), []);

  // Report the windowed draft height so the row allocator shrinks the
  // transcript for a multi-line draft instead of the input box growing the
  // live frame past the terminal (per-keystroke scrollback churn). One frame
  // of lag (signal set post-render) beats a whole draft-lifetime of overflow.
  const inputDisplayWidth = Math.max(1, columns - INPUT_BAR_DECORATION_COLUMNS);
  const disabledMessage = disabled ? props.disabledMessage : undefined;
  const layout = useTextInputLayout(
    value,
    disabledMessage || (disabled && props.collapseWhenDisabled)
      ? undefined
      : inputDisplayWidth,
    disabled ? 1 : INPUT_BAR_MAX_CONTENT_ROWS,
  );
  const draftContentRows = disabledMessage
    ? Math.min(
        INPUT_BAR_MAX_CONTENT_ROWS,
        wrappedRowCount(
          disabledMessage.tone
            ? toneLineText(disabledMessage.tone, disabledMessage.text)
            : disabledMessage.text,
          inputDisplayWidth,
        ),
      )
    : (layout?.height ?? 1);
  useEffect(() => {
    inputBarContentRows.set(draftContentRows);
  }, [draftContentRows]);
  useEffect(() => () => inputBarContentRows.set(1), []);

  if (disabled && props.collapseWhenDisabled) return <></>;

  let emptyInputText: string | undefined;
  if (!conversationStarted)
    emptyInputText = offersSteps
      ? 'Ask about this project, ↓ for the step above, / for commands'
      : 'Ask about this project, or type / for commands';
  else if (offersSteps)
    emptyInputText = '↓ to choose a next step, or write your own';

  return (
    <Box flexDirection="column">
      {showPalette ? (
        <SlashPalette
          matches={matches}
          onPick={(cmd, intent) => {
            acceptSlashCommand(cmd, intent, query);
          }}
        />
      ) : null}
      {reverseSearchOpen ? (
        <ReverseSearch
          history={history}
          onCommit={(line) => {
            replaceDraft(line);
            reverseSearchOpenSignal.set(false);
          }}
          onCancel={() => reverseSearchOpenSignal.set(false)}
        />
      ) : null}
      <Box
        borderStyle="round"
        borderColor={COLOR_BORDER}
        paddingX={1}
        aria-role="textbox"
        aria-state={{ disabled }}
      >
        <Text aria-hidden color={COLOR_HINT}>
          {POINTER}{' '}
        </Text>
        <Box
          flexGrow={1}
          flexShrink={1}
          height={draftContentRows}
          overflowY="hidden"
        >
          {disabledMessage ? (
            disabledMessage.tone ? (
              <ToneLine
                tone={disabledMessage.tone}
                text={disabledMessage.text}
              />
            ) : (
              <Text dimColor>{disabledMessage.text}</Text>
            )
          ) : (
            <TextInput
              value={value}
              placeholder={emptyInputText}
              focus={keyboardActive && !disabled && !reverseSearchOpen}
              onChange={setValue}
              layout={layout}
              // While the palette shows multiple rows it owns ↑/↓ for row
              // selection; history recall would clobber the draft mid-navigation.
              onHistoryUp={
                paletteOwnsArrows ? undefined : () => browseHistory(-1)
              }
              onHistoryDown={
                paletteOwnsArrows ? undefined : () => browseHistory(1)
              }
              readLatestValue={() => readDraft().text}
              prepareInputChunk={
                showPalette ? replaceSlashTriggerInput : undefined
              }
              shouldDropInputChunk={holdsKeystroke}
              // Esc clears the slash, closing the palette; typing reopens it.
              onEscape={showPalette ? clearDraft : undefined}
              transformPaste={transformPaste}
              onImagePaste={onImagePaste}
              onInputChunkSubmit={handleInputChunkSubmit}
              onSubmit={showPalette ? () => undefined : handleSubmit}
              onSubmitHeld={
                showPalette
                  ? undefined
                  : (submitted) => handleSubmit(submitted, 'turn')
              }
            />
          )}
        </Box>
      </Box>
    </Box>
  );
}
