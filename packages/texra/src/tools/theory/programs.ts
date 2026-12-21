/**
 * The theory plugin's programs. `annotate` reviews LaTeX files by adding
 * `\criticize` annotations: a child edits the files in place, and the
 * program checks in code that nothing outside the annotations changed and
 * says so in its answer when something did. `transcribe` starts one
 * child with the launch's media attached, which writes them as a LaTeX
 * file.
 *
 * Each module is a file of `programs/`, built into this table as its text.
 * A step records the module sources it ran, so a resumed run replays the
 * program it started with.
 */
import type { Program } from '@texra-ai/worldline/plugins';

import annotate from './programs/annotate.js?raw';
import transcribe from './programs/transcribe.js?raw';

/** The theory plugin's script modules, by name: one per program. */
export const THEORY_MODULES = Object.freeze({ annotate, transcribe });

/** The modules that are programs; each answers with its child's reply. */
export const THEORY_PROGRAMS = Object.freeze({
  annotate: Object.freeze({
    description:
      'Review the LaTeX files in `inputFiles` by inserting `\\criticize{comment}{severity}{confidence}` annotations in place, using the review perspective in the instruction if given. Reports main findings and flags any file modified outside annotations.',
    tools: Object.freeze(['subagent', 'read_file']),
  }),
  transcribe: Object.freeze({
    description:
      'Transcribe `mediaFiles` (handwriting, scans, or audio) into a new LaTeX file in the project. Defaults to `transcript.tex` unless the instruction specifies another filename.',
    tools: Object.freeze(['subagent']),
  }),
} satisfies Record<string, Program>);
