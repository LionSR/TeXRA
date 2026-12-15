import { Exit, Schema } from 'effect';
import { describe, expect, it } from 'vitest';

import { readCallInput } from '@agent/runtime/loop/toolGuard';

describe('a call input whose schema check throws', () => {
  it('fails that call instead of escaping the dispatch', () => {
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
  });
});
