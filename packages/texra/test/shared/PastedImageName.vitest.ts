import { describe, expect, it } from 'vitest';

import {
  deleteImageChip,
  renumberImageChips,
} from '@texra/shared/utils/pastedImageName';

describe('pasted image chips', () => {
  it('finds the chip beside the caret and renumbers the rest', () => {
    const text = 'see [Image #1] and [Image #2]';
    const hasImage = (label: string) =>
      label === '[Image #1]' || label === '[Image #2]';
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
    const first = { name: 'a.png', reference: '[Image #1]' };
    const images = [first, { name: 'b.png', reference: '[Image #2]' }];
    const next = renumberImageChips('see [Image #2]', images);
    expect(next.rewrite('see [Image #2]')).toBe('see [Image #1]');
    expect(next.images).toEqual([{ name: 'b.png', reference: '[Image #1]' }]);
    const full = 'see [Image #10] then [Image #1] then [Image #10]';
    const reordered = renumberImageChips(full, [
      first,
      { name: 'b.png', reference: '[Image #10]' },
    ]);
    expect(reordered.rewrite('see [Image #10]')).toBe('see [Image #1]');
    expect(reordered.rewrite(full)).toBe(
      'see [Image #1] then [Image #2] then [Image #1]',
    );
    expect(reordered.images).toEqual([
      { name: 'b.png', reference: '[Image #1]' },
      { name: 'a.png', reference: '[Image #2]' },
    ]);
  });
});
