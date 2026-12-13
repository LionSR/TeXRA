import { Schema } from 'effect';

import { formatResultCount } from '@texra-ai/worldline/schemas';
/**
 * Platform-agnostic diagnostic formatting utilities.
 *
 * Provides counting and formatting helpers that work with any diagnostic
 * object matching the `GenericDiagnostic` interface. Both VS Code diagnostics
 * and Lean tool diagnostics satisfy this interface.
 */

const PositionSchema = Schema.Struct({
  line: Schema.Int,
  character: Schema.Int,
});

/**
 * Minimal diagnostic shape required by the formatting functions, and what a
 * service window answers a diagnostics call with. Compatible with
 * `vscode.Diagnostic` and a Lean diagnostic. Severity levels match
 * `vscode.DiagnosticSeverity` values (Error=0, Warning=1, Information=2,
 * Hint=3).
 */
export const GenericDiagnosticSchema = Schema.Struct({
  severity: Schema.Literals([0, 1, 2, 3]),
  message: Schema.String,
  range: Schema.Struct({ start: PositionSchema, end: PositionSchema }),
});
export type GenericDiagnostic = typeof GenericDiagnosticSchema.Type;
export type DiagnosticSeverity = GenericDiagnostic['severity'];

/**
 * Each severity's label and its plural, indexed by severity (Error=0 …
 * Hint=3), which is also formatting order.
 */
const SEVERITY_CONFIG = [
  { label: 'error', plural: 'errors' },
  { label: 'warning', plural: 'warnings' },
  { label: 'info', plural: 'info' },
  { label: 'hint', plural: 'hints' },
] as const satisfies Record<DiagnosticSeverity, object>;

const SEVERITIES = [0, 1, 2, 3] as const satisfies DiagnosticSeverity[];

/** How many diagnostics each severity has, indexed by severity. */
type SeverityCounts = [number, number, number, number];

/** Count diagnostics by severity level. */
export function countBySeverity(
  diagnostics: readonly GenericDiagnostic[],
): SeverityCounts {
  const counts: SeverityCounts = [0, 0, 0, 0];
  for (const d of diagnostics) counts[d.severity]++;
  return counts;
}

/**
 * Format severity counts as a human-readable summary string.
 * Example: "3 errors, 2 warnings, 1 hint"
 */
export function formatCounts(counts: SeverityCounts): string {
  const parts = SEVERITIES.filter((severity) => counts[severity] > 0).map(
    (severity) => {
      const { label, plural } = SEVERITY_CONFIG[severity];
      return formatResultCount(counts[severity], label, plural);
    },
  );
  return parts.length > 0 ? parts.join(', ') : 'No issues';
}

/**
 * Format diagnostics as an indented message list, one entry per diagnostic;
 * a message's further lines (a Lean goal state) are indented under its
 * first, so each entry starts where its line number is.
 * Example:
 *   10: [error] Unexpected token
 *   15: [warning] Unused variable
 */
function formatMessageList(diagnostics: readonly GenericDiagnostic[]): string {
  return diagnostics
    .map((d) => {
      const line = d.range.start.line + 1;
      const label = SEVERITY_CONFIG[d.severity].label;
      return `  ${line}: [${label}] ${d.message.replaceAll('\n', '\n    ')}`;
    })
    .join('\n');
}

/** `header` over the list of `diagnostics`, or `header` alone when there
 *  are none. */
export function withMessageList(
  header: string,
  diagnostics: readonly GenericDiagnostic[],
): string {
  return diagnostics.length > 0
    ? `${header}\n\n${formatMessageList(diagnostics)}`
    : header;
}
