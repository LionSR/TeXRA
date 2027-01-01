// The readline-style keymap of TextInput, which `/help` also prints. Earlier
// entries win, so modified chords (Alt-Backspace, Ctrl/Alt-arrows) precede
// their unmodified bases. Keys that need component state (Enter, newline, Esc,
// ↑/↓, Ctrl-V) are handled in TextInput.

import type { Key } from 'ink';
import { joinFacts } from '@texra-ai/worldline/schemas';
import {
  isCtrlInput,
  isUnhandledControlInput,
  metaChordInput,
} from '@cli/tui/inputKeys';
import {
  deleteAtCursor,
  deleteBeforeCursor,
  deleteNextWord,
  deletePreviousWord,
  deleteToEnd,
  deleteToStart,
  insertText,
  lineEndCursor,
  lineStartCursor,
  nextGraphemeCursor,
  nextWordCursor,
  previousGraphemeCursor,
  previousWordCursor,
  type CursorEdit,
  type TextEdit,
} from './textInputEditing';

type TextInputKey = Partial<Key>;

type TextInputBinding = {
  /** The chord and what it does, for `/help`; none for a self-evident key. */
  readonly help?: string;
  readonly matches: (input: string, key: TextInputKey) => boolean;
} & (
  | { readonly edit: CursorEdit }
  | { readonly move: (value: string, cursor: number) => number }
);

const wordModified = (key: TextInputKey): boolean =>
  key.ctrl === true || key.meta === true;

const TEXT_INPUT_BINDINGS: readonly TextInputBinding[] = [
  {
    help: '`Ctrl-W / Alt-Backspace` delete word left',
    matches: (input, key) =>
      isCtrlInput(input, key, 'w') ||
      ((key.backspace === true || key.delete === true) && key.meta === true),
    edit: deletePreviousWord,
  },
  {
    help: '`Alt-D` delete word right',
    matches: (input, key) => metaChordInput(input, key) === 'd',
    edit: deleteNextWord,
  },
  {
    help: '`Alt-B / Ctrl-←` word left',
    matches: (input, key) =>
      metaChordInput(input, key) === 'b' ||
      (key.leftArrow === true && wordModified(key)),
    move: previousWordCursor,
  },
  {
    help: '`Alt-F / Ctrl-→` word right',
    matches: (input, key) =>
      metaChordInput(input, key) === 'f' ||
      (key.rightArrow === true && wordModified(key)),
    move: nextWordCursor,
  },
  {
    matches: (_input, key) => key.backspace === true,
    edit: deleteBeforeCursor,
  },
  {
    matches: (_input, key) => key.delete === true,
    edit: deleteAtCursor,
  },
  {
    matches: (_input, key) => key.leftArrow === true,
    move: previousGraphemeCursor,
  },
  {
    matches: (_input, key) => key.rightArrow === true,
    move: nextGraphemeCursor,
  },
  {
    matches: (input, key) => key.home === true || isCtrlInput(input, key, 'a'),
    move: lineStartCursor,
  },
  {
    matches: (input, key) => key.end === true || isCtrlInput(input, key, 'e'),
    move: lineEndCursor,
  },
  {
    help: '`Ctrl-U` delete to line start',
    matches: (input, key) => isCtrlInput(input, key, 'u'),
    edit: deleteToStart,
  },
  {
    help: '`Ctrl-K` delete to line end',
    matches: (input, key) => isCtrlInput(input, key, 'k'),
    edit: deleteToEnd,
  },
];

export function matchTextInputBinding(
  input: string,
  key: TextInputKey,
): TextInputBinding | undefined {
  return TEXT_INPUT_BINDINGS.find((binding) => binding.matches(input, key));
}

/** The `/help` row of the editing chords. */
export function textInputEditingHelp(): string {
  return joinFacts(TEXT_INPUT_BINDINGS.map(({ help }) => help));
}

interface TextInputChunkEdit extends TextEdit {
  readonly submit: boolean;
}

/** Apply a batched terminal input chunk. Raw control bytes dispatch through
 *  the keymap above (Ctrl-A/E/U/K/W); other control bytes are dropped. */
export function applyTerminalInputChunk(
  value: string,
  cursor: number,
  input: string,
): TextInputChunkEdit {
  let edit: TextEdit = { value, cursor };
  let submit = false;
  // Text waiting to be inserted. A run goes in whole: inserted one code
  // point at a time, the first half of an emoji sequence could join what
  // follows the cursor and the second half would land after it.
  let run = '';
  const insertRun = () => {
    if (run !== '') edit = insertText(edit.value, edit.cursor, run);
    run = '';
  };

  const chars = [...input];
  for (let index = 0, ch = chars[0]; ch !== undefined; ch = chars[++index]) {
    if (ch === '\n') {
      run += '\n';
      continue;
    }
    if (ch === '\r') {
      if (chars[index + 1] === '\n' && index + 2 < chars.length) {
        run += '\n';
        index += 1;
        continue;
      }
      submit = true;
      break;
    }

    const binding = matchTextInputBinding(ch, {});
    if (binding) {
      insertRun();
      edit =
        'edit' in binding
          ? binding.edit(edit.value, edit.cursor)
          : {
              value: edit.value,
              cursor: binding.move(edit.value, edit.cursor),
            };
      continue;
    }
    if (!isUnhandledControlInput(ch)) run += ch;
  }
  insertRun();

  return { ...edit, submit };
}
