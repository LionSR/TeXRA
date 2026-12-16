import * as assert from 'node:assert';
import * as path from 'node:path';

import { it } from '@effect/vitest';
import { Effect, FileSystem } from 'effect';
import { describe, it as test } from 'vitest';

import {
  locateLatexMatches,
  readUncommentedLatex,
} from '@texra/latex/latexParsingUtils';

/** `tex` as the file's readers see it: its comments removed. */
const uncommented = (tex: string) => {
  const texPath = path.join('/workspace', 'main.tex');
  return readUncommentedLatex(texPath).pipe(
    Effect.provide(
      FileSystem.layerNoop({
        readFile: () => Effect.succeed(new TextEncoder().encode(tex)),
      }),
    ),
  );
};

describe('readUncommentedLatex', () => {
  it.effect('drops a command commented out after a line break', () =>
    Effect.gen(function* () {
      // `\\` ends the row; the `%` after it starts a comment.
      const text = yield* uncommented(
        'a & b \\\\% \\input{dropped}\n\\input{kept}',
      );
      assert.strictEqual(text, 'a & b \\\\\\input{kept}');
    }),
  );

  it.effect('keeps what follows a URL with a percent escape', () =>
    Effect.gen(function* () {
      const text = yield* uncommented('\\url{http://a/b%20c} \\input{real}');
      assert.strictEqual(text, '\\url{http://a/b%20c} \\input{real}');
    }),
  );

  test('a label after a URL with a percent escape is not commented out', () => {
    const live = '\\url{http://a.com/x%20y} \\label{sec:a}';
    const dead = 'text % \\label{sec:a}';
    const label = /\\label/g;
    assert.strictEqual(
      [...locateLatexMatches(live, live.matchAll(label))].length,
      1,
    );
    assert.strictEqual(
      [...locateLatexMatches(dead, dead.matchAll(label))].length,
      0,
    );
  });
});
