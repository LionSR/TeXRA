import { describe, expect, it } from 'vitest';

import { replaceLiteral } from '@tools/fileEditFlow';

describe('replaceLiteral', () => {
  // String.prototype.replace interprets these as replacement patterns; the
  // replacement must insert them verbatim for LaTeX and code edits.
  const dollarPatterns = [
    '$&',
    "$'",
    '$`',
    '$$',
    '$1',
    'a$&b$$c',
    '\\sum_{i=1}^{n} $x_i$',
  ] as const;

  it('inserts replacement patterns verbatim for a unique match', () => {
    for (const replacement of dollarPatterns) {
      expect(
        replaceLiteral('before OLD after', 'OLD', replacement, false),
      ).toBe(`before ${replacement} after`);
    }
  });
});
