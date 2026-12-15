/**
 * The plugin table with native plugins added (`withNatives`).
 *
 * Failure modes:
 * - a native plugin that runs on another native plugin is withheld when its
 *   name sorts before that plugin's;
 * - native plugins that run on each other in a cycle are listed.
 */
import { describe, expect, it } from 'vitest';

import { toolTable, withNatives } from '@tools/toolTable';

describe('native plugins that run on each other', () => {
  it('load whatever their names, and a cycle is withheld', () => {
    const native = (id: string, requires: readonly string[]) => ({
      plugin: { id, requires },
      digest: `${id}@1`,
    });
    const { table, withheld } = withNatives(toolTable([]), [
      native('plugin:a', ['plugin:z']),
      native('plugin:z', []),
      native('plugin:b', ['plugin:c']),
      native('plugin:c', ['plugin:b']),
    ]);
    expect([...table.entries.keys()]).toStrictEqual(['plugin:z', 'plugin:a']);
    expect(
      withheld.map(({ native, reason }) => [native.plugin.id, reason]),
    ).toStrictEqual([
      [
        'plugin:b',
        'plugin plugin:b runs on plugin plugin:c, which is not listed.',
      ],
      [
        'plugin:c',
        'plugin plugin:c runs on plugin plugin:b, which is not listed.',
      ],
    ]);
  });
});
