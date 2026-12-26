/**
 * Host-neutral contracts between the Lean tools and the `lake` server pool.
 * LSP shapes stay structural so this boundary does not depend on the packaging
 * details of `vscode-languageserver-protocol`.
 */

// Third-party imports
import { Schema } from 'effect';

// Local imports - utils
import { collapseWhitespace } from '@texra-ai/worldline/schemas';
import type { GenericDiagnostic } from '@texra/tools/diagnosticFormatting';

// Constants and commands

/** Marketplace ID of the Lean 4 VS Code extension. */
export const LEAN4_EXTENSION_ID = 'leanprover.lean4';

/** The install page of elan, the toolchain manager that puts `lake` on PATH. */
export const LEAN_INSTALL_URL =
  'https://leanprover-community.github.io/install/';

/** What to do when no `lake` answers: the one hint the plugin's status and a
 *  Lean server that did not start both give. */
export const LAKE_INSTALL_HINT = `Install elan so that \`lake\` is on PATH (${LEAN_INSTALL_URL}).`;

/**
 * One `lean_project` command: `description` is both the line the tool prose
 * shows for the command and the summary on its executed result; `group` is
 * the prose section it lists under.
 */
interface LeanProjectCommandSpec {
  readonly group: string;
  readonly description: string;
}

/**
 * Project-scope commands surfaced by `lean_project`, in declaration order.
 * Single source of truth: the tool's input enum, its prose, and its result
 * summaries all derive from this table (see `LspTools.ts`). Each spec is
 * frozen too: `Object.freeze` is shallow, and the table crosses a module
 * boundary.
 */
export const LEAN_PROJECT_COMMANDS = Object.freeze({
  restart_server: Object.freeze({
    group: 'Server',
    description: 'Restart the entire Lean language server',
  }),
  stop_server: Object.freeze({
    group: 'Server',
    description: 'Stop the Lean language server',
  }),
  build: Object.freeze({
    group: 'Project',
    description: 'Build the project (runs lake build)',
  }),
  clean: Object.freeze({
    group: 'Project',
    description: 'Clean project build artifacts',
  }),
  fetch_cache: Object.freeze({
    group: 'Project',
    description: 'Download Mathlib build cache for the project',
  }),
} satisfies Record<string, LeanProjectCommandSpec>);
export type LeanProjectCommand = keyof typeof LEAN_PROJECT_COMMANDS;

// LSP contracts

const LspPositionSchema = Schema.Struct({
  line: Schema.Finite,
  character: Schema.Finite,
});

export const LspRangeSchema = Schema.Struct({
  start: LspPositionSchema,
  end: LspPositionSchema,
});

const LspMarkedStringSchema = Schema.Union([
  Schema.String,
  Schema.Struct({ language: Schema.String, value: Schema.String }),
]);

/** Reply to `textDocument/hover`. */
const LspHoverSchema = Schema.Struct({
  contents: Schema.Union([
    LspMarkedStringSchema,
    Schema.Struct({ kind: Schema.String, value: Schema.String }),
    Schema.Array(LspMarkedStringSchema),
  ]),
  range: Schema.optional(LspRangeSchema),
});

// Lean tool contracts

/** Response from $/lean/plainGoal LSP request */
const PlainGoalSchema = Schema.Struct({
  goals: Schema.Array(Schema.String),
  rendered: Schema.String,
});

/** Response from $/lean/plainTermGoal LSP request */
const PlainTermGoalSchema = Schema.Struct({ goal: Schema.String });

/**
 * What `lean_inspect` asks Lean at a position, by inspection: the LSP request
 * and the schema of Lean's non-null answer. The tool's input enum is this
 * table's keys.
 */
export const LEAN_INSPECTIONS = Object.freeze({
  goal: Object.freeze({ method: '$/lean/plainGoal', reply: PlainGoalSchema }),
  term_goal: Object.freeze({
    method: '$/lean/plainTermGoal',
    reply: PlainTermGoalSchema,
  }),
  hover: Object.freeze({ method: 'textDocument/hover', reply: LspHoverSchema }),
});
export type LeanInspection = keyof typeof LEAN_INSPECTIONS;
/** Lean's answer to the inspection `K`. */
export type LeanInspectionReply<K extends LeanInspection> =
  (typeof LEAN_INSPECTIONS)[K]['reply']['Type'];

/**
 * A file's diagnostics, the answer of
 * {@link LeanLanguageServices.fetchDiagnosticsForFile}. A file that could not
 * be opened and a Lean that could not serve it are that call's failures, not
 * values here.
 */
export interface FetchDiagnosticsResult {
  readonly diagnostics: GenericDiagnostic[];
  /**
   * False when Lean had not reported the file elaborated by the end of the
   * wait: `diagnostics` are the ones so far, not the file's verdict.
   */
  readonly complete: boolean;
  /** Axioms in the same version of the file that `diagnostics` describe. */
  readonly axioms: readonly string[];
}

/**
 * A Lean call could not be served: no Lake project above the file, a file
 * that could not be read, a server that did not start (with the setup
 * advice), a server that stopped under the call, or a project command that
 * failed. The pool words the message once, for the model to read.
 */
export class LeanFailed extends Schema.TaggedError<LeanFailed>()('LeanFailed', {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

// Helpers

/** Extract text value from hover contents (handles all LSP content formats) */
export function extractHoverText(
  contents: LeanInspectionReply<'hover'>['contents'],
): string {
  if (typeof contents === 'string') {
    return contents;
  }

  if ('value' in contents) {
    return contents.value;
  }

  return contents
    .map((item) => (typeof item === 'string' ? item : item.value))
    .join('\n\n');
}

/**
 * The axioms `source` declares with the `axiom` command, each as its name
 * and statement on one line (the declaration up to the next line that
 * starts a command), in order, so an axiom whose statement changed reads as
 * a different one: a scan of the text outside comments and string literals, since
 * Lean's server reports nothing about axioms on its own (only a
 * `#print axioms <name>` command in the file does, one declaration at a
 * time). So it sees neither an axiom a macro expands to, nor one declared
 * in a file this one imports, nor a proof that leans on the compiler
 * (`native_decide`) rather than on a declared axiom. An `axiom` inside a
 * syntax quotation counts as one: a macro that writes axioms is as much a
 * way around a proof as an axiom is, so the scan errs towards naming it.
 */
export function declaredAxioms(source: string): string[] {
  // Comments and strings leave a separator. Only a skipped character
  // literal can join two fragments into the word being sought.
  if (!/axiom|'"'|'\\/.test(source)) return [];

  // Copy ordinary code in spans. The capture is a raw string's hash marks.
  const token = /--|\/-|r(#*)"|"|'"'|'\\/g;
  let code = '';
  for (let at = 0; at < source.length;) {
    token.lastIndex = at;
    const match = token.exec(source);
    if (!match) {
      code += source.slice(at);
      break;
    }
    code += source.slice(at, match.index);
    at = token.lastIndex;
    const [opening, hashes] = match;
    if (opening === '--') {
      const end = source.indexOf('\n', at);
      at = end === -1 ? source.length : end;
    } else if (opening === '/-') {
      // Block comments nest.
      let depth = 1;
      while (at < source.length && depth > 0) {
        const opens = source.startsWith('/-', at);
        const closes = source.startsWith('-/', at);
        if (opens) depth += 1;
        if (closes) depth -= 1;
        at += opens || closes ? 2 : 1;
      }
      code += ' ';
    } else if (opening === `'"'`) {
      // The character literal of a double quote opens no string.
      continue;
    } else if (opening === "'\\") {
      const end = source.indexOf("'", at + 1);
      at = end === -1 ? source.length : end + 1;
    } else if (
      hashes !== undefined &&
      !/[\p{L}\p{N}_.'!?]/u.test(source[match.index - 1] ?? '')
    ) {
      const close = `"${hashes}`;
      const end = source.indexOf(close, at);
      at = end === -1 ? source.length : end + close.length;
      code += ' ';
    } else {
      // An r at the end of an identifier does not introduce a raw string.
      if (hashes !== undefined) code += opening.slice(0, -1);
      while (at < source.length && source[at] !== '"')
        at += source[at] === '\\' ? 2 : 1;
      at += 1;
      code += ' ';
    }
  }
  return [
    ...code.matchAll(
      /(?<![\p{L}\p{N}_.«'!?])axiom\s+(\S[^\n]*(?:\n[ \t]+[^\n]*)*)/gu,
    ),
  ].flatMap(([, declared]) =>
    declared === undefined ? [] : collapseWhitespace(declared),
  );
}
