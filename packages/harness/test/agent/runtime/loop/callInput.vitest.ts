import { Exit, Schema } from 'effect';
import { describe, expect, it } from 'vitest';

import { readCallInput } from '@agent/runtime/loop/toolGuard';
import { replayable } from '@agent/runtime/run/tools';

describe('a call input whose schema check throws', () => {
  it('fails that call and is not replayed, instead of escaping the dispatch', () => {
    const schema = Schema.Struct({
      path: Schema.String.check(
        Schema.makeFilter((path: string) => {
          if (path === 'boom') throw new Error('check threw');
          return true;
        }),
      ),
    });
    const { decoded } = readCallInput({ schema }, { path: 'boom' });
    expect(Exit.isFailure(decoded)).toBe(true);

    const warnings: string[] = [];
    const replay = replayable(
      { toolName: 'read_file', replay: 'safe' },
      'safe',
      decoded,
      { warn: (message: string) => void warnings.push(message) },
    );
    expect(replay).toBe(false);
    expect(warnings).toEqual([
      'The stored arguments of read_file could not be checked; the call is asked about instead of re-run.',
    ]);
  });
});
