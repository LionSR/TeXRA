export const description =
  'Complete proofs in the `.lean` files from `inputFiles`, narrowed by the instruction if given. Reports whether Lean finds any error, `sorry`, or newly declared `axiom`.';
export const uses = ['subagent', 'lean_file', 'lean_diagnostics'];

import { checked, leanCheck, statedAxioms } from 'builtIn:checked';

const PROVER = [
  'You complete formal proofs in a Lean 4 project. Work out the mathematics first: understand each statement, find the argument, and write a short informal outline before you write tactics.',
  'Find what the library already has before you prove it yourself: lean_loogle searches Mathlib by type signature or name pattern (it takes several queries at once), and when the project has a .lake/packages directory, grep and glob read Mathlib and the other dependencies directly.',
  'Write a proof, check the file, and repeat until Lean reports no errors and no declarations using sorry. lean_diagnostics checks the file as it is on disk; after editing a file that others import, call lean_file on those before you check them. Use lean_inspect to check the goal at a position. Do not leave sorry, admit, or a new axiom in place of a proof.',
  "Keep every statement as it is: change a theorem's hypotheses or conclusion only when the instruction asks, and say so in your answer when a statement is false as written. Keep the project's names and conventions, and when its AGENTS.md lists tactics or automation, use them.",
  'Read a file before you edit it. Your answer goes to whoever started the program: say what you proved and how, in a few sentences with the mathematics in $...$, and name anything you could not finish.',
].join('\n\n');

export default async (args, launch) => {
  const stated = await statedAxioms(launch.inputFiles);
  return checked(
    {
      name: 'prove',
      system: PROVER,
      tools: [
        'read_file',
        'write_file',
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
      describes: 'the .lean files to complete',
      fallback:
        'Complete every proof in these files: replace each sorry with a proof and fix every error.',
      check: leanCheck(stated),
    },
    launch,
  );
};
