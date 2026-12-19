import { describe, expect, it } from 'vitest';

import {
  draftImageChip,
  imageChip,
  nextImageNumber,
} from '@texra/shared/utils/pastedImageName';

describe('pasted image chips', () => {
  it('numbers a new chip after the ones already in the draft', () => {
    expect(nextImageNumber('')).toBe(1);
    expect(nextImageNumber('look at [Image #1] and [Image #3]')).toBe(4);
    expect(nextImageNumber('[Paste 2 · 10 lines]')).toBe(1);
  });

  it("uses an image's own chip, else its file name in brackets", () => {
    expect(
      draftImageChip({ fileName: 'pasted_1_abc.png', chip: '[Image #1]' }),
    ).toBe('[Image #1]');
    expect(draftImageChip({ fileName: 'figure.png' })).toBe(
      imageChip('figure.png'),
    );
  });
});
