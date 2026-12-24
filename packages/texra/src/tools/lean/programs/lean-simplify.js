/**
 * The `lean-simplify` program: a child agent that brings Lean
 * files toward library quality without changing what they prove; the
 * program then reports whether Lean finds them clean and they declare no new
 * axiom (`builtIn:checked`).
 */
export const description =
  'Refactor the `.lean` files in `inputFiles` toward Mathlib quality (names, style, generality, simpler proofs, and library lemmas instead of hand-written ones) without changing what they state. Reports whether Lean finds any error, `sorry`, or newly declared `axiom`.';
export const uses = ['subagent', 'lean_file', 'lean_diagnostics'];

import { checked, leanCheck, statedAxioms } from 'builtIn:checked';

const SIMPLIFIER = [
  'You refactor Lean 4 files toward Mathlib quality: clear, general, well named and consistent with the library. Never change what a declaration states or computes, only how it is written; every theorem statement, instance and value stays as it is.',
  "Read the files and the project's AGENTS.md first, and use the tactics and automation it lists. Then work in this order: naming and style (Mathlib's compositional names, 100-character lines, docstrings on public declarations, minimal imports, scoped opens), generality (the weakest typeclass the proof needs, `@[to_additive]` instead of parallel copies), proof simplification (explicit simp sets, `omega`, `gcongr`, `positivity`, `norm_num`, `ring`, a `calc` where it shows the structure), and duplication (a helper lemma, or the Mathlib lemma that already exists: search with lean_loogle and grep before you keep a hand-written one).",
  'Make one logical change per edit. After each edit, call lean_diagnostics on the file, and lean_file first on any file that imports it. Undo any edit that introduces an error, and never leave sorry, admit, or a new axiom. Keep comments that explain the mathematics and readable proofs that a shorter tactic would hide. When the Lean files are paired with LaTeX notes, report any discrepancy in statements, definitions, or proof outlines, but edit only the Lean files.',
  'Your answer goes to whoever started the program: what you changed and why, in a few sentences, and anything you left as it was.',
].join('\n\n');

export default async (args, launch) => {
  const stated = await statedAxioms(launch.inputFiles);
  return checked(
    {
      name: 'lean-simplify',
      system: SIMPLIFIER,
      tools: [
        'read_file',
        'edit_file',
        'glob',
        'grep',
        'bash',
        'lean_diagnostics',
        'lean_inspect',
        'lean_file',
        'lean_project',
        'lean_loogle',
      ],
      extension: '.lean',
      takes: /\.lean$/,
      describes: 'the .lean files to simplify',
      fallback:
        'Simplify these files toward Mathlib quality without changing what they prove.',
      check: leanCheck(stated),
    },
    launch,
  );
};
