// Native Ink text input.
//
// Built directly on `useInput` + `usePaste` — no `ink-text-input` dependency.
// usePaste auto-enables bracketed paste mode so multi-line pastes arrive as
// a single string and never trigger `onSubmit` on the first embedded `\n`.

import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Box, Text, useInput, usePaste, type Key } from 'ink';
import { Cause, Effect } from 'effect';
import stringWidth from 'string-width';

import {
  isPlainReturnInput,
  isCtrlInput,
  isTextInputNewlineInput,
  isUnhandledControlInput,
} from '@cli/tui/inputKeys';
import { isTuiColorEnabled } from '@cli/tui/noColorOutput';
import {
  restingCursor,
  graphemeAt,
  insertText,
  maskDisplayValue,
  verticalCursorMove,
  type TextEdit,
} from './textInputEditing';
import { textInputDisplayWindow, textInputLayout } from './textInputDisplay';
import {
  applyTerminalInputChunk,
  matchTextInputBinding,
} from './textInputBindings';
import { NO_IMAGE_PASTES, type ImagePastes } from './imagePasteQueue';
import { useActiveDraft } from './activeDraft';
import type { ProcessServices } from '@texra-ai/worldline/host';
import { normalizeLineEndings } from '@texra/shared/utils/lineEndings';
import { GLYPH_CARET, POINTER } from '@cli/tui/ui/glyphs';

const IMAGE_PASTE_TIMEOUT_MS = 15_000;

interface TextInputProps {
  readonly value: string;
  readonly placeholder?: string;
  readonly focus?: boolean;
  /** The same measured rows that size the surrounding box. */
  readonly layout?: ReturnType<typeof textInputLayout>;
  readonly onSubmit: (value: string) => void;
  /** Shift-Tab submits through this instead of `onSubmit` (the chat's
   *  composer: a message held until the agent's turn ends). */
  readonly onSubmitHeld?: (value: string) => void;
  readonly onInputChunkSubmit?: (value: string) => void;
  readonly onChange: (value: string) => void;
  /** ↑ pressed while the caret is on the first line of the draft (where ↑ has
   *  no in-draft meaning) — input bars use this for shell-style history
   *  recall. Within a multiline draft, ↑/↓ move the caret between lines. */
  readonly onHistoryUp?: () => void;
  /** ↓ pressed while the caret is on the last line of the draft. */
  readonly onHistoryDown?: () => void;
  /** Optionally transform pasted text before it is inserted — e.g. collapse a
   *  large paste into a `[Pasted text #N +M lines]` chip and stash the content
   *  elsewhere. Defaults to inserting the paste verbatim. */
  readonly transformPaste?: (text: string) => string;
  /** Delete a whole chip adjacent to the caret instead of one character:
   *  backspace takes the chip before the caret, delete the chip at it. */
  readonly deleteChip?: (
    value: string,
    cursor: number,
    direction: 'backward' | 'forward',
  ) => TextEdit | undefined;
  /** Ctrl-V image paste: the OS-clipboard probe, the pastes it runs among
   *  (which a submit waits for), and where a failure is reported. */
  readonly onImagePaste?: {
    /** The probe as a program: it yields the chip text to insert (e.g.
     *  `[Image #1]`), or null when there is no image on the clipboard. This
     *  input owns the one run, under the timeout below. */
    readonly probe: () => Effect.Effect<string | null, Error, ProcessServices>;
    readonly pastes: ImagePastes;
    readonly onError: (error: unknown) => void;
  };
  /** Optional parent-owned value ref for same-tick programmatic draft changes. */
  readonly readLatestValue?: () => string;
  /** Optional parent-owned edit applied before a raw terminal chunk is handled. */
  readonly prepareInputChunk?: (
    input: string,
    value: string,
    cursor: number,
  ) => TextEdit | undefined;
  readonly shouldDropInputChunk?: (input: string, key: Key) => boolean;
  /** Esc pressed while this input owns the keyboard. */
  readonly onEscape?: () => void;
  /** Render the value as bullets (secret entry, e.g. an API key). Display-only:
   *  the captured value, edits, and paste are unaffected. */
  readonly masked?: boolean;
}

/** A text input behind the pointer gutter: the one-line answer a card or
 *  form asks for. */
const PROMPT_PREFIX = `${POINTER} `;
/** Columns a prompt's `› ` takes before its input, which the input's own
 *  wrap width leaves out. */
export const PROMPT_PREFIX_COLUMNS = stringWidth(PROMPT_PREFIX);

/** Only the draft and available space determine its line breaks. */
export function useTextInputLayout(
  value: string,
  width: number | undefined,
  maxRows: number,
) {
  return useMemo(
    () =>
      width === undefined ? undefined : textInputLayout(value, width, maxRows),
    [value, width, maxRows],
  );
}

export function PromptInput({
  marginTop,
  width,
  ...props
}: Omit<TextInputProps, 'layout'> & {
  readonly marginTop?: number;
  /** The columns the prompt has, its gutter included. Given one, the input
   *  stays on one row and a long draft scrolls. */
  readonly width?: number;
}): React.JSX.Element {
  const layout = useTextInputLayout(
    props.value,
    width === undefined
      ? undefined
      : Math.max(1, width - PROMPT_PREFIX_COLUMNS),
    1,
  );
  return (
    <Box marginTop={marginTop ?? 0}>
      <Text>{PROMPT_PREFIX}</Text>
      {layout === undefined ? (
        <TextInput {...props} />
      ) : (
        <Box flexGrow={1} flexShrink={1} height={1} overflowY="hidden">
          <TextInput {...props} layout={layout} />
        </Box>
      )}
    </Box>
  );
}

export function TextInput(props: TextInputProps): React.JSX.Element {
  const { value, placeholder, onChange, onInputChunkSubmit, onSubmit } = props;
  const focus = props.focus ?? true;
  const [internalCursor, setInternalCursor] = useState(value.length);
  const cursor = restingCursor(value, internalCursor);
  const display = useMemo(
    () => textInputDisplayWindow(value, cursor, props.layout),
    [value, cursor, props.layout],
  );

  // Edits update the ref synchronously, so batched keys and async image
  // pastes always see the latest caret. A replacement from the parent
  // (history, a slash pick, a clear) puts the caret at the end.
  const latestStateRef = useRef({ value, cursor });
  useLayoutEffect(() => {
    if (latestStateRef.current.value !== value) {
      latestStateRef.current = { value, cursor: value.length };
      setInternalCursor(value.length);
    }
  }, [value]);
  const imagePasteQueue = props.onImagePaste?.pastes ?? NO_IMAGE_PASTES;

  function moveCursor(next: number) {
    const { value } = latestStateRef.current;
    const cursor = restingCursor(value, next);
    latestStateRef.current = { value, cursor };
    setInternalCursor(cursor);
  }

  function applyEdit(edit: TextEdit) {
    const cursor = restingCursor(edit.value, edit.cursor);
    latestStateRef.current = { value: edit.value, cursor };
    onChange(edit.value);
    setInternalCursor(cursor);
  }

  function latestDraft(): TextEdit {
    const external = props.readLatestValue?.();
    if (external !== undefined && external !== latestStateRef.current.value) {
      latestStateRef.current = { value: external, cursor: external.length };
      setInternalCursor(external.length);
    }
    return latestStateRef.current;
  }

  function insertIntoLatestDraft(text: string) {
    const { value, cursor } = latestDraft();
    applyEdit(insertText(value, cursor, text));
  }

  useActiveDraft(() => {
    if (
      latestDraft().value.length === 0 &&
      !imagePasteQueue.hasPending() &&
      !imagePasteQueue.hasDeferredAction()
    ) {
      return false;
    }
    imagePasteQueue.discardPending();
    applyEdit({ value: '', cursor: 0 });
    return true;
  }, focus);

  function submitAfterImagePastes(
    handler: (value: string) => void,
    submitted: string,
  ) {
    if (!imagePasteQueue.deferUntilIdle(() => handler(latestDraft().value))) {
      handler(submitted);
    }
  }

  useInput(
    (input, key) => {
      if (key.escape) {
        imagePasteQueue.cancelDeferredAction();
        props.onEscape?.();
        return;
      }
      if (imagePasteQueue.hasDeferredAction()) {
        // A visible Enter already committed this draft. Ignore later keystrokes
        // until clipboard probes finish so the deferred submit is neither
        // overwritten nor allowed to clear a newer draft.
        return;
      }
      if (props.shouldDropInputChunk?.(input, key)) return;
      const latest = latestDraft();

      if (isTextInputNewlineInput(input, key)) {
        // Ctrl-J (universal) or Shift+Enter (Kitty-protocol terminals) →
        // literal newline. Kills the legacy `/multi` ceremony.
        applyEdit(insertText(latest.value, latest.cursor, '\n'));
        return;
      }
      if (isPlainReturnInput(input, key)) {
        submitAfterImagePastes(onSubmit, latest.value);
        return;
      }
      if (key.tab && key.shift && props.onSubmitHeld) {
        submitAfterImagePastes(props.onSubmitHeld, latest.value);
        return;
      }
      if (key.upArrow || key.downArrow) {
        const moved = verticalCursorMove(
          latest.value,
          latest.cursor,
          key.upArrow ? -1 : 1,
        );
        if (moved !== undefined) {
          moveCursor(moved);
        } else {
          (key.upArrow ? props.onHistoryUp : props.onHistoryDown)?.();
        }
        return;
      }
      if (
        props.deleteChip &&
        !key.meta &&
        !key.ctrl &&
        (key.backspace === true || key.delete === true)
      ) {
        const chip = props.deleteChip(
          latest.value,
          latest.cursor,
          key.backspace ? 'backward' : 'forward',
        );
        if (chip) {
          applyEdit(chip);
          return;
        }
      }
      // Stateless editing chords dispatch through the declarative keymap;
      // unmatched meta/ctrl combos fall through to the drop branch below.
      const binding = matchTextInputBinding(input, key);
      if (binding) {
        if ('edit' in binding)
          applyEdit(binding.edit(latest.value, latest.cursor));
        else moveCursor(binding.move(latest.value, latest.cursor));
        return;
      }
      const imagePaste = props.onImagePaste;
      if (isCtrlInput(input, key, 'v') && imagePaste) {
        // Insert the chip at whatever the caret is when the probe finishes
        // (read from a ref, not a keypress-time snapshot) so typing during
        // the probe isn't clobbered. The probe runs on the process runtime
        // with an Effect timeout; `matchCause` finishes every outcome. A draft
        // discard or runtime disposal interrupts the fiber, which is not a
        // paste failure to report.
        imagePasteQueue.add(
          Effect.suspend(imagePaste.probe).pipe(
            Effect.timeout(IMAGE_PASTE_TIMEOUT_MS),
            Effect.matchCause({
              onFailure: (cause) => {
                if (Cause.hasInterrupts(cause)) return;
                const error = Cause.squash(cause);
                imagePaste.onError(
                  Cause.isTimeoutError(error)
                    ? new Error('Image paste timed out.')
                    : error,
                );
              },
              onSuccess: (chip) => {
                if (chip) insertIntoLatestDraft(chip);
              },
            }),
          ),
        );
        return;
      }
      // Drop unhandled control/meta combos; pass printable input through.
      if (
        key.meta ||
        (key.ctrl && input.length === 1) ||
        isUnhandledControlInput(input) ||
        !input
      ) {
        return;
      }
      const draft =
        props.prepareInputChunk?.(input, latest.value, latest.cursor) ?? latest;
      const edit = applyTerminalInputChunk(draft.value, draft.cursor, input);
      if (edit.submit) {
        submitAfterImagePastes(onInputChunkSubmit ?? onSubmit, edit.value);
      } else if (edit.value !== latest.value || edit.cursor !== latest.cursor) {
        applyEdit(edit);
      }
    },
    { isActive: focus },
  );

  // Bracketed paste arrives as ONE string and is not forwarded to useInput,
  // so newlines in the paste are preserved literally instead of firing Enter.
  // Most terminals send a pasted line break as CR, which the draft holds as
  // LF like a typed one: Ink prints no CR, so two pasted lines would show
  // as one and reach the model with the CR in them.
  // `transformPaste` (when supplied) may collapse a large paste into a chip;
  // otherwise the paste is inserted as it is.
  usePaste(
    (pasted) => {
      if (imagePasteQueue.hasDeferredAction()) return;
      const text = normalizeLineEndings(pasted);
      const toInsert = props.transformPaste?.(text) ?? text;
      insertIntoLatestDraft(toInsert);
    },
    { isActive: focus },
  );

  // Reverse-video is SGR; under NO_COLOR/--no-color/TERM=dumb the stream strips
  // it and the cursor vanishes. Glyph caret replaces the under-cursor cell in
  // place (same column budget as inverse) so near-full lines do not rewrap.
  const glyphCaret = !isTuiColorEnabled();
  const caretCell = (cell = ' ') =>
    glyphCaret ? <Text>{GLYPH_CARET}</Text> : <Text inverse>{cell}</Text>;

  if (value.length === 0) {
    if (!focus) {
      return placeholder ? <Text dimColor>{placeholder}</Text> : <Text> </Text>;
    }
    return (
      <Text>
        {caretCell()}
        {placeholder ? <Text dimColor>{placeholder}</Text> : null}
      </Text>
    );
  }

  // Mask only at the render layer. maskDisplayValue preserves length, so the
  // caret index from textInputDisplayWindow stays valid against the masked text.
  const shownValue = props.masked
    ? maskDisplayValue(display.value)
    : display.value;

  if (!focus) return <Text>{shownValue}</Text>;

  const before = shownValue.slice(0, display.cursor);
  const cell = graphemeAt(shownValue, display.cursor);
  const ch = cell?.text;
  const after = shownValue.slice(cell?.end ?? shownValue.length);
  // Inverse-on-newline collapses to nothing visible; render the caret as a
  // leading space and let the literal newline carry the line break.
  if (ch?.endsWith('\n')) {
    return (
      <Text>
        {before}
        {caretCell()}
        {'\n'}
        {after}
      </Text>
    );
  }
  return (
    <Text>
      {before}
      {caretCell(ch ?? ' ')}
      {after}
    </Text>
  );
}
