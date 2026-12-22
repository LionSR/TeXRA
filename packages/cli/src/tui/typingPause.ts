import { createContext, useEffect, useState } from 'react';
import { useInput, type Key } from 'ink';

/** The gap between keys that ends a burst of typing. */
const TYPING_PAUSE_MS = 400;

/** True while keys are still meant for what was on screen before: the
 *  prompt, its choices and its note field leave them alone. */
export const TypingAhead = createContext(false);

/**
 * True from the mount until no key arrives for {@link TYPING_PAUSE_MS}. A
 * request can open in the middle of a word, and a letter of that word must
 * not answer it (`a` would approve every later edit). `onKey` receives the
 * keys typed meanwhile.
 */
export function useTypingAhead(
  onKey?: (input: string, key: Key) => void,
): boolean {
  const [ahead, setAhead] = useState(true);
  const [keys, setKeys] = useState(0);
  useInput(
    (input, key) => {
      setKeys((count) => count + 1);
      onKey?.(input, key);
    },
    { isActive: ahead },
  );
  useEffect(() => {
    if (!ahead) return;
    const pause = setTimeout(() => setAhead(false), TYPING_PAUSE_MS);
    return () => clearTimeout(pause);
  }, [ahead, keys]);
  return ahead;
}
