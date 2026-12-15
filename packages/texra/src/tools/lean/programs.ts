/**
 * The lean4 plugin's programs: `prove` completes the proofs in Lean files,
 * `lean-simplify` brings them toward library quality without changing what
 * they prove, `blueprint` writes or brings up to date a LeanBlueprint
 * document, and `lean-search` finds what Mathlib and the project already
 * have. Each runs one child agent, told the program's system text and
 * given the file, shell and Lean tools. The three that change files then
 * check the child's work in code and report what the check found: `prove`
 * and `lean-simplify` with Lean's own diagnostics (no error, no `sorry`)
 * and the `axiom` declarations the files gained since the run started
 * (none), `blueprint` with the leanblueprint CLI's own build and declaration
 * check. The checks are what make them programs and not a sentence of a
 * prompt.
 *
 * Each module is a file of `programs/`, built into this table as its text.
 * A step records the module sources it ran, so a resumed run replays the
 * program it started with.
 */
import type { Program } from '@texra-ai/worldline/plugins';

import blueprint from './programs/blueprint.js?raw';
import leanSearch from './programs/lean-search.js?raw';
import leanSimplify from './programs/lean-simplify.js?raw';
import prove from './programs/prove.js?raw';
import checked from './programs/checked.js?raw';

/** The lean4 plugin's script modules, by name: `checked`, which the
 *  programs that change files share, and one per program. */
export const LEAN_MODULES = Object.freeze({
  checked,
  prove,
  'lean-simplify': leanSimplify,
  blueprint,
  'lean-search': leanSearch,
});

/** The modules that are programs. The checked programs work over
 *  `inputFiles` with an optional instruction and answer with their check's
 *  report and their child's reply; `lean-search` takes an instruction and
 *  answers with its child's reply. */
export const LEAN_PROGRAMS = Object.freeze({
  prove: Object.freeze({
    description:
      'Complete proofs in the `.lean` files from `inputFiles`, narrowed by the instruction if given. Reports whether Lean finds any error, `sorry`, or newly declared `axiom`.',
    tools: Object.freeze(['subagent', 'lean_file', 'lean_diagnostics']),
  }),
  'lean-simplify': Object.freeze({
    description:
      'Refactor the `.lean` files in `inputFiles` toward Mathlib quality (names, style, generality, simpler proofs, and library lemmas instead of hand-written ones) without changing what they state. Reports whether Lean finds any error, `sorry`, or newly declared `axiom`.',
    tools: Object.freeze(['subagent', 'lean_file', 'lean_diagnostics']),
  }),
  'lean-search': Object.freeze({
    description:
      'Search Mathlib and the project for existing lemmas, APIs, or formalizations matching the instruction. Returns names, types, imports, and what is missing. Leaves files unchanged unless asked.',
    tools: Object.freeze(['subagent']),
  }),
  blueprint: Object.freeze({
    description:
      'Write or update a LeanBlueprint document using its `.tex` files in `inputFiles`, then report whether `leanblueprint web` and `leanblueprint checkdecls` pass. Requires the leanblueprint CLI.',
    tools: Object.freeze(['subagent', 'bash']),
  }),
} satisfies Record<string, Program>);
