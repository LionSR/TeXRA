import * as assert from 'node:assert';

import { describe, it } from 'vitest';

import {
  locateLatexMatches,
  stripLatexComments,
} from '@texra/latex/latexParsingUtils';

describe('LaTeX comments', () => {
  it('drops a command commented out after a line break', () => {
    // `\\` ends the row; the `%` after it starts a comment.
    assert.strictEqual(
      stripLatexComments('a & b \\\\% \\input{dropped}\n\\input{kept}'),
      'a & b \\\\\\input{kept}',
    );
  });

  it('keeps what follows a URL with a percent escape', () => {
    const text = '\\url{http://a/b%20c} \\input{real}';
    assert.strictEqual(stripLatexComments(text), text);
  });

  it('a label after a URL with a percent escape is not commented out', () => {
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
