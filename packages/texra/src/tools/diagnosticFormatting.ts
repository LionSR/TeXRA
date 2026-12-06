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
 * Each severity's label, its plural and the markdown section it belongs to,
 * indexed by severity (Error=0 … Hint=3), which is also formatting order;
 * info and hint deliberately share a section.
 */
const SEVERITY_CONFIG = [
  { label: 'error', plural: 'errors', sectionTitle: 'Errors' },
  { label: 'warning', plural: 'warnings', sectionTitle: 'Warnings' },
  { label: 'info', plural: 'info', sectionTitle: 'Info/Hints' },
  { label: 'hint', plural: 'hints', sectionTitle: 'Info/Hints' },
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
 * Format diagnostics as indented message list.
 * Example:
 *   10: [error] Unexpected token
 *   15: [warning] Unused variable
 */
export function formatMessageList(
  diagnostics: readonly GenericDiagnostic[],
): string {
  return diagnostics
    .map((d) => {
      const line = d.range.start.line + 1;
      const label = SEVERITY_CONFIG[d.severity].label;
      return `  ${line}: [${label}] ${d.message}`;
    })
    .join('\n');
}

/**
 * Format diagnostics grouped by severity as markdown sections.
 * Example:
 * ## Errors (2)
 *
 * **Line 10:** Unexpected token
 * **Line 20:** Missing semicolon
 */
export function formatGroupedSections(
  diagnostics: readonly GenericDiagnostic[],
): string {
  const bySectionTitle = Map.groupBy(
    diagnostics,
    (d) => SEVERITY_CONFIG[d.severity].sectionTitle,
  );
  const sections: Array<[title: string, items: GenericDiagnostic[]]> = [
    'Errors',
    'Warnings',
    'Info/Hints',
  ].map((title) => [title, bySectionTitle.get(title) ?? []]);

  return sections
    .filter(([, items]) => items.length > 0)
    .map(([title, items]) => {
      const lines = items
        .map((d) => `**Line ${d.range.start.line + 1}:** ${d.message}`)
        .join('\n\n');
      return `## ${title} (${items.length})\n\n${lines}`;
    })
    .join('\n\n');
}
