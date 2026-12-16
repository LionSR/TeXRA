/**
 * The `\criticize{message}{severity}{confidence}` annotations the `annotate`
 * program writes into a document, found by the brace-balanced macro scanner
 * (`@texra/latex/braceBalancedMacro`) and parsed with their positions for the
 * editor's decorations.
 */

import { Schema } from 'effect';

import { findBraceBalancedMacroCalls } from '@texra/latex/braceBalancedMacro';
import { locateLatexMatches } from '@texra/latex/latexParsingUtils';

/**
 * The `\\criticize` scale, which the `CRITICIZE` text of
 * `packages/texra/src/tools/theory/programs/annotate.js` states beside the
 * macro: severity 0 (verified correct) to 5 (fatal), confidence 1
 * (speculative) to 5 (certain). The parser, the diagnostics tool's input and
 * the entry a host receives all read these two.
 */
export const CriticismSeveritySchema = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 5 }),
);
export const CriticismConfidenceSchema = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 5 }),
);
const isSeverity = Schema.is(CriticismSeveritySchema);
const isConfidence = Schema.is(CriticismConfidenceSchema);

interface CriticismAnnotation {
  message: string;
  severity: number;
  confidence: number;
  /** 0-based line index in the source */
  line: number;
  /** 0-based UTF-16 column on `line` */
  column: number;
  /** Length of the matched `\criticize{...}{...}{...}` substring */
  length: number;
}

const INTEGER = /^\d+$/;

function parseIntegerOrNaN(text: string): number {
  return INTEGER.test(text) ? Number.parseInt(text, 10) : NaN;
}

export function parseCriticismAnnotations(
  source: string,
): CriticismAnnotation[] {
  const out: CriticismAnnotation[] = [];
  const calls = findBraceBalancedMacroCalls(source, '\\criticize', 3);
  for (const { match, line, column } of locateLatexMatches(source, calls)) {
    const [message, severityText, confidenceText] = match.args;
    const severity = parseIntegerOrNaN(severityText.trim());
    const confidence = parseIntegerOrNaN(confidenceText.trim());
    if (isSeverity(severity) && isConfidence(confidence)) {
      out.push({
        message,
        severity,
        confidence,
        line,
        column,
        length: match.end - match.index,
      });
    }
  }

  return out;
}
