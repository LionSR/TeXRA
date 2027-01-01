import * as assert from 'node:assert';

import { describe, it } from 'vitest';

import { locateLatexMatches } from '@texra/latex/latexParsingUtils';

describe('LaTeX comments', () => {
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
