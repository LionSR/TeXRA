import { describe, expect, it } from 'vitest';

import { parseCriticismAnnotations } from '@texra/latex/criticismParser';

describe('parseCriticismAnnotations', () => {
  it('accepts whitespace before arguments and severity zero', () => {
    const annotations = parseCriticismAnnotations(
      'before\n\\criticize {verified \\textbf{step}} {0} {5}\n' +
        '\\criticize{over\ntwo lines}{3}{4}',
    );

    expect(annotations).toMatchObject([
      {
        message: 'verified \\textbf{step}',
        severity: 0,
        confidence: 5,
        line: 1,
        column: 0,
        endLine: 1,
        endColumn: 43,
      },
      // The underline runs to the end of the call, on its last line.
      { line: 2, column: 0, endLine: 3, endColumn: 16 },
    ]);
  });

  it('skips a commented-out call and keeps one after an escaped percent', () => {
    const annotations = parseCriticismAnnotations(
      '% \\criticize{fixed}{3}{4}\n50\\% \\criticize{open}{2}{3}\n',
    );

    expect(annotations).toMatchObject([{ message: 'open', line: 1 }]);
  });
});
