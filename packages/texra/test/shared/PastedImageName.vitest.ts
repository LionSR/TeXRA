import { describe, expect, it } from 'vitest';

import {
  draftImageChip,
  imageChip,
  imageChipAt,
  nextImageNumber,
  renumberImageChips,
} from '@texra/shared/utils/pastedImageName';

describe('pasted image chips', () => {
  it('numbers a new chip after the ones already in the draft', () => {
    expect(nextImageNumber('')).toBe(1);
    expect(nextImageNumber('look at [Image #1] and [Image #3]')).toBe(4);
    expect(nextImageNumber('[Paste 2 · 10 lines]')).toBe(1);
  });

  it('finds the chip beside the caret and renumbers the rest', () => {
    const text = 'see [Image #1] and [Image #2]';
    expect(imageChipAt(text, 14, 'backward')).toEqual({ start: 4, end: 14 });
    expect(imageChipAt(text, 15, 'forward')).toBeUndefined();
    expect(imageChipAt('[Image #2]', 0, 'forward')).toEqual({
      start: 0,
      end: 10,
    });
    const images = [
      { fileName: 'a.png', chip: '[Image #1]' },
      { fileName: 'b.png', chip: '[Image #2]' },
    ];
    const next = renumberImageChips('see [Image #2]', images);
    expect(next.text).toBe('see [Image #1]');
    expect(next.images[1]?.chip).toBe('[Image #1]');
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
