/**
 * The `\criticize{message}{severity}{confidence}` annotations the `annotate`
 * program writes into a document, found by the brace-balanced macro scanner
 * (`@latex/braceBalancedMacro`) and parsed with their positions for the
 * editor's decorations.
 */

import { Schema } from 'effect';

import { findBraceBalancedMacroCalls } from '@latex/braceBalancedMacro';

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

/** Every complete `\criticize{…}{…}{…}` call in `source`, in order. */
function criticizeCalls(source: string) {
  const macro = '\\criticize';
  return source.includes(macro)
    ? findBraceBalancedMacroCalls(source, macro, 3)
    : [];
}

function parseIntegerOrNaN(text: string): number {
  return INTEGER.test(text) ? Number.parseInt(text, 10) : NaN;
}

/**
 * Running line/column cursor: advances forward through `source` so the total
 * cost of converting many offsets stays O(N) instead of O(N × matches).
 */
class LineColCursor {
  private offset = 0;
  private line = 0;
  private lineStart = 0;
  private readonly source: string;
  constructor(source: string) {
    this.source = source;
  }

  advanceTo(target: number): { line: number; column: number } {
    while (this.offset < target) {
      if (this.source[this.offset] === '\n') {
        this.line++;
        this.lineStart = this.offset + 1;
      }
      this.offset++;
    }
    return { line: this.line, column: this.offset - this.lineStart };
  }
}

export function parseCriticismAnnotations(
  source: string,
): CriticismAnnotation[] {
  const out: CriticismAnnotation[] = [];
  const cursor = new LineColCursor(source);
  for (const call of criticizeCalls(source)) {
    const [message, severityText, confidenceText] = call.args;
    const severity = parseIntegerOrNaN(severityText.trim());
    const confidence = parseIntegerOrNaN(confidenceText.trim());
    // A call outside the scale is not decorated.
    if (isSeverity(severity) && isConfidence(confidence)) {
      const { line, column } = cursor.advanceTo(call.start);
      out.push({
        message,
        severity,
        confidence,
        line,
        column,
        length: call.end - call.start,
      });
    }
  }

  return out;
}
