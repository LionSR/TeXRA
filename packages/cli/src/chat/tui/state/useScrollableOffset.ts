import { Number as Num } from 'effect';
import { useEffect, useState } from 'react';
import { useInput } from 'ink';

/**
 * Scroll offset for a bounded modal region (approval diffs, command previews,
 * delegation prompts, transcripts). Keeps the offset within
 * [0, maxScrollOffset], also when a resize shrinks the bound, and binds ↑/↓
 * and PgUp/PgDn while there is anything to scroll.
 */
export function useScrollableOffset({
  active = true,
  initialOffset = 0,
  maxScrollOffset,
  pageRows,
  resetKey,
}: {
  /** Release the key bindings while another surface owns ↑/↓ (e.g. a
   *  feedback text input); the offset itself is retained. */
  readonly active?: boolean;
  /** Row shown initially and restored whenever `resetKey` changes.
   *  `Infinity` is the end, which the region then follows as rows arrive
   *  until the user scrolls up. */
  readonly initialOffset?: number;
  readonly maxScrollOffset: number;
  readonly pageRows: number;
  /** Return to `initialOffset` whenever this changes (e.g. new content). */
  readonly resetKey?: unknown;
}): { scrollOffset: number; scrollable: boolean } {
  // Held unclamped, so an offset at `Infinity` stays at a moving end.
  const [held, setHeld] = useState(initialOffset);
  const scrollable = maxScrollOffset > 0;

  function scrollBy(delta: number): void {
    setHeld((current) => {
      const next = Math.min(current, maxScrollOffset) + delta;
      return next >= maxScrollOffset && initialOffset === Infinity
        ? Infinity
        : Num.clamp(next, { minimum: 0, maximum: maxScrollOffset });
    });
  }

  useEffect(() => setHeld(initialOffset), [resetKey]);

  useInput(
    (_input, key) => {
      if (key.downArrow) scrollBy(1);
      else if (key.upArrow) scrollBy(-1);
      else if (key.pageDown) scrollBy(pageRows);
      else if (key.pageUp) scrollBy(-pageRows);
    },
    { isActive: scrollable && active },
  );

  return {
    scrollOffset: Math.min(held, Math.max(0, maxScrollOffset)),
    scrollable,
  };
}
