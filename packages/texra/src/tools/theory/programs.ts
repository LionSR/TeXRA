/**
 * The theory plugin's programs. `annotate` reviews LaTeX files by adding
 * `\criticize` annotations: a child edits the files in place, and the
 * program checks in code that nothing outside the annotations changed and
 * says so in its answer when something did. `transcribe` starts one
 * child with the launch's media attached, which writes them as a LaTeX
 * file.
 *
 * Each module is a file of `programs/`, built into this table as its text,
 * and begins with the header that names its description and tools.
 * A step records the module sources it ran, so a resumed run replays the
 * program it started with.
 */
import annotate from './programs/annotate.js?raw';
import transcribe from './programs/transcribe.js?raw';

/** The theory plugin's script modules, by name: one per program, each
 *  answering with its child's reply. */
export const THEORY_MODULES = Object.freeze({ annotate, transcribe });
