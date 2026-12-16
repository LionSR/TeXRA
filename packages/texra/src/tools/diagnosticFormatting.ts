// Third-party imports
import { Schema } from 'effect';

// Local imports
import { formatResultCount } from '@texra-ai/worldline/schemas';

/** The two reports the editor and Lean can give for a file. */
export const DiagnosticCommandSchema = Schema.Literals(['list', 'count']);

/** Error, warning, information and hint, in VS Code's order. */
export const DiagnosticSeveritySchema = Schema.Literals([0, 1, 2, 3]);

/** The fields the formatter reads from either a VS Code or a Lean diagnostic. */
export interface GenericDiagnostic {
  readonly severity: typeof DiagnosticSeveritySchema.Type;
  readonly message: string;
  readonly range: { readonly start: { readonly line: number } };
}

/**
 * Each severity's label and its plural, indexed by severity (Error=0 …
 * Hint=3), which is also formatting order.
 */
const SEVERITY_CONFIG = [
  { label: 'error', plural: 'errors' },
  { label: 'warning', plural: 'warnings' },
  { label: 'info', plural: 'info' },
  { label: 'hint', plural: 'hints' },
] as const satisfies Record<GenericDiagnostic['severity'], object>;

/**
 * Count once, collecting messages only for a list. A pending Lean report
 * uses its own heading above the same messages.
 */
export function diagnosticReport(
  command: typeof DiagnosticCommandSchema.Type,
  diagnostics: readonly GenericDiagnostic[],
) {
  const counts: [number, number, number, number] = [0, 0, 0, 0];
  const messages: string[] = [];
  for (const diagnostic of diagnostics) {
    const { severity } = diagnostic;
    counts[severity]++;
    if (command === 'list') {
      const line = diagnostic.range.start.line + 1;
      const label = SEVERITY_CONFIG[severity].label;
      const message = diagnostic.message.replaceAll('\n', '\n    ');
      messages.push(`  ${line}: [${label}] ${message}`);
    }
  }
  const parts = DiagnosticSeveritySchema.literals
    .filter((severity) => counts[severity] > 0)
    .map((severity) => {
      const { label, plural } = SEVERITY_CONFIG[severity];
      return formatResultCount(counts[severity], label, plural);
    });
  return {
    errors: counts[0],
    summary: parts.length > 0 ? parts.join(', ') : 'No issues',
    details: messages.length > 0 ? `\n\n${messages.join('\n')}` : '',
  };
}
