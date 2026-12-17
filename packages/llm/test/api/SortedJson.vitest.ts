// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports
import { sortedJson } from '../../src/api/continuation.js';

/** What `JSON.stringify` writes for `value`, with every object's keys sorted. */
const sortedNative = (value: unknown): string => {
  const sort = (node: unknown): unknown =>
    Array.isArray(node)
      ? node.map(sort)
      : node !== null && typeof node === 'object'
        ? Object.fromEntries(
            Object.keys(node)
              .toSorted()
              .map((key) => [
                key,
                sort((node as Record<string, unknown>)[key]),
              ]),
          )
        : node;
  return JSON.stringify(sort(JSON.parse(JSON.stringify(value))));
};

describe('sortedJson', () => {
  it('reads each value through toJSON, as JSON.stringify does', () => {
    const inner = {
      x: 1,
      toJSON: (key: string) => ({ inner: key }),
    };
    const body = {
      z: new Date(Date.UTC(2026, 0, 2)),
      a: { toJSON: () => ({ b: 2, a: 1 }) },
      outer: { toJSON: () => inner },
    };
    expect(sortedJson(body)).toBe(sortedNative(body));
  });
});
