import { Array as Arr } from 'effect';

/**
 * Edit distance between two strings where an adjacent transposition counts as
 * one edit (optimal string alignment). A plausible typo is at most a third
 * of the longer name away, with at least one edit allowed. Length alone
 * rules out a long pasted token before allocating a matrix for it.
 */
export function typoDistance(a: string, b: string): number | undefined {
  const limit = Math.max(1, Math.floor(Math.max(a.length, b.length) / 3));
  if (Math.abs(a.length - b.length) > limit) return undefined;
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  // Row i starts at i (i deletions); row 0 is j (j insertions).
  const rows = [Array.from({ length: b.length + 1 }, (_cell, j) => j)];
  const at = (i: number, j: number) => Arr.getUnsafe(Arr.getUnsafe(rows, i), j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    rows.push(row);
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const transposed =
        i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row.push(
        Math.min(
          at(i - 1, j) + 1,
          at(i, j - 1) + 1,
          at(i - 1, j - 1) + cost,
          transposed ? at(i - 2, j - 2) + 1 : Infinity,
        ),
      );
    }
  }
  const distance = at(a.length, b.length);
  return distance <= limit ? distance : undefined;
}
