import { describe, expect, it } from 'vitest';
import { tailOf } from '@utils/text/excerpt';

describe('tailOf', () => {
  it('does not split surrogate pairs at the truncation boundary', () => {
    // "𐍈" (U+10348) is encoded as two UTF-16 code units: high D800, low DF48.
    // text = "𐍈Y" (length 3); maxChars = 2 ⇒ cut at index 1, which is the
    // *low* surrogate of the pair. Without the surrogate-aware fix the slice
    // would yield a lone low surrogate ("\uDF48Y"); with the fix the cut
    // advances past it and we drop the whole codepoint.
    expect(tailOf('𐍈Y', 2)).toBe('Y');
  });
});
