import { describe, expect, it } from 'vitest';

import {
  deleteImageChip,
  imageChips,
  renumberImageChips,
} from '@texra/shared/utils/pastedImageName';

describe('pasted image chips', () => {
  it('recovers the order of distinct references even with gaps in numbering', () => {
    const { chips, next } = imageChips(
      'see [Image #3], [Image #2] and [Image #3]',
    );
    expect([...chips]).toEqual(['[Image #3]', '[Image #2]']);
    expect(next).toBe(4);
    expect(imageChips('[Paste 2 · 10 lines]').next).toBe(1);
  });

  it('finds the chip beside the caret and renumbers the rest', () => {
    const text = 'see [Image #1] and [Image #2]';
    const hasImage = (id: number) => id === 1 || id === 2;
    expect(deleteImageChip(text, 14, 'backward', hasImage)).toEqual({
      value: 'see  and [Image #2]',
      cursor: 4,
    });
    expect(deleteImageChip(text, 15, 'forward', hasImage)).toBeUndefined();
    expect(
      deleteImageChip('[Image #9]', 0, 'forward', hasImage),
    ).toBeUndefined();
    expect(deleteImageChip('[Image #2]', 0, 'forward', hasImage)).toEqual({
      value: '',
      cursor: 0,
    });
    const images = [
      { name: 'a.png', reference: '[Image #1]' },
      { name: 'b.png', reference: '[Image #2]' },
    ];
    const next = renumberImageChips('see [Image #2]', images, 4);
    expect(next.text).toBe('see [Image #1]');
    expect(next.cursor).toBe(4);
    expect(next.images).toEqual([{ name: 'b.png', reference: '[Image #1]' }]);
    const reordered = renumberImageChips(
      'see [Image #10] then [Image #1] then [Image #10]',
      [images[0], { name: 'b.png', reference: '[Image #10]' }],
      'see [Image #10]'.length,
    );
    expect(reordered.cursor).toBe('see [Image #1]'.length);
    expect(reordered.text).toBe(
      'see [Image #1] then [Image #2] then [Image #1]',
    );
    expect(reordered.images).toEqual([
      { name: 'b.png', reference: '[Image #1]' },
      { name: 'a.png', reference: '[Image #2]' },
    ]);
  });

  it('keeps a named attachment when a numbered image is removed', () => {
    const named = { name: 'figure.png', reference: '[figure.png]' };
    const pasted = { name: 'b.png', reference: '[Image #2]' };
    expect(
      renumberImageChips('[figure.png]', [named, pasted], 0).images,
    ).toEqual([named]);
  });
});
