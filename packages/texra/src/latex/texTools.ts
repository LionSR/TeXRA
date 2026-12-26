// Node imports
import * as path from 'node:path';

// External imports
import { Effect, FileSystem, Schema } from 'effect';

// Local imports
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { Settings } from '@texra-ai/worldline/plugins';
import { envVar } from '@texra-ai/llm';
import { statIfPresent } from '@texra-ai/worldline/node';
import {
  splitContentLines,
  type FileLocation,
} from '@texra-ai/worldline/schemas';
import { runTool } from '@texra/utils/system/toolChecks';
import type { LatexCompiler } from '@texra/shared/constants/latexToolchain';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import {
  INCLUDE_WORKSPACE_IN_TEXINPUTS_SETTING,
  TIKZ_INPUT_DIRECTORY_SETTING,
} from '@texra/shared/settings/texraSettings';

/** Why a preview cannot start in a window with no folder open. */
export const NO_PROJECT_FOLDER = 'No project folder open';

// Raw tail, no TeX-log parsing -- a deliberate choice:
// tex compile logs are noisy and heuristic parsing is a losing game, so every
// caller gets the same last-N-lines excerpt an LLM or a human can read as-is.
const LOG_TAIL_LINES = 200;

/**
 * Read the tail of the `.log` file a LaTeX engine drops next to its output.
 * {@link compileLatex2Pdf} logs it with every failed build, so the failure
 * comes with enough context to act on.
 */
const readCompileLogTail = Effect.fn('texTools.readCompileLogTail')(
  function* (logAbs: string) {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* fs.open(logAbs);
    let end: bigint = (yield* file.stat).size;
    let blockBytes = 32n * 1024n;
    let breaks = 0;
    const parts: Uint8Array[] = [];
    // One extra LF covers a final line break and keeps the first partial
    // line, including any split UTF-8 character, out of the excerpt.
    while (end > 0n && breaks <= LOG_TAIL_LINES) {
      const start = end > blockBytes ? end - blockBytes : 0n;
      const block = Buffer.allocUnsafe(Number(end - start));
      let used = 0;
      while (used < block.length) {
        const n = yield* file.read(block.subarray(used), {
          position: start + BigInt(used),
        });
        if (n === 0) break;
        used += n;
      }
      const bytes = block.subarray(0, used);
      // Keep the extra LF until decoding, so a literal BOM immediately
      // following it remains part of the text.
      let i = used;
      while (i > 0 && breaks <= LOG_TAIL_LINES) {
        i = bytes.lastIndexOf(10, i - 1);
        if (i < 0) break;
        breaks++;
      }
      parts.push(breaks > LOG_TAIL_LINES ? bytes.subarray(i) : bytes);
      end = start;
      // A long diagnostic may span many ordinary blocks.
      blockBytes = 1024n * 1024n;
    }
    const bytes =
      parts.length === 1 ? parts[0] : Buffer.concat(parts.reverse());
    const text = new TextDecoder().decode(bytes);
    return splitContentLines(text).slice(-LOG_TAIL_LINES).join('\n');
  },
  (read, logAbs) =>
    read.pipe(
      Effect.scoped,
      Effect.catchTag('PlatformError', (error) =>
        Effect.succeed(`(no LaTeX log at ${logAbs}: ${error.message})`),
      ),
    ),
);

// `path.delimiter` throughout, so the joined value is ':'-separated on POSIX
// and ';'-separated on Windows, which is what kpathsea parses on each.
function buildKpathseaSearchPath(
  prependPaths: readonly string[],
  existingValue: string | undefined,
): string {
  const D = path.delimiter;
  const prefix = prependPaths
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(D);
  const value = existingValue ? `${prefix}${D}${existingValue}` : prefix;
  return value.endsWith(D) ? value : `${value}${D}`;
}

/**
 * The kpathsea search-path overrides (TEXINPUTS / BIBINPUTS / BSTINPUTS) for
 * compiling a document in `documentDir`, prepended onto any inherited values.
 * The document's own directory comes first — ahead of `.` (the compiler's
 * cwd, which is the workspace root, not the document's folder) so a
 * subfolder document's relative `\input{…}` resolves against its own tree
 * rather than a same-named file at the workspace root. The workspace root
 * (when the settings put it on the search path) and the TikZ directory
 * follow. Bibliography search omits `.` and TikZ — only directories that can
 * hold `.bib`/`.bst` matter there.
 *
 * The three inherited values come from the ambient Effect `ConfigProvider`
 * (the live process environment in production). The subprocess still inherits
 * the rest of `process.env` via `executeCommand`'s `commandEnv`, so these keys
 * only override the three search paths that need prepending.
 */
const latexInputEnv = Effect.fn('texTools.latexInputEnv')(function* (
  documentDir: string,
  workspaceRoot: string | undefined,
  tikzInputDirectory: string,
): Effect.fn.Return<Record<string, string>> {
  const [tex, bib, bst] = yield* Effect.all([
    envVar('TEXINPUTS'),
    envVar('BIBINPUTS'),
    envVar('BSTINPUTS'),
  ]);
  // A blank part is dropped by `buildKpathseaSearchPath`.
  const workspaceParts = workspaceRoot ? [workspaceRoot] : [];
  const texInputParts = [
    documentDir,
    '.',
    ...workspaceParts,
    tikzInputDirectory,
  ];
  const bibSearchParts = [documentDir, ...workspaceParts];
  return {
    TEXINPUTS: buildKpathseaSearchPath(texInputParts, tex),
    BIBINPUTS: buildKpathseaSearchPath(bibSearchParts, bib),
    BSTINPUTS: buildKpathseaSearchPath(bibSearchParts, bst),
  };
});

/**
 * A LaTeX file that could not be built to show, in the sentence a host
 * shows: no engine installed, no project folder, or a build that wrote no
 * PDF. A build's log tail goes to the app log, not the sentence: a toast or
 * a native dialog cannot scroll a log of a few hundred lines.
 */
export class LatexBuildFailed extends Schema.TaggedError<LatexBuildFailed>()(
  'LatexBuildFailed',
  { message: Schema.String },
) {}

/**
 * Compile a LaTeX file to PDF to show it, into `outputDirectory` (where the
 * host's viewer reads the PDF, made when absent), answering the absolute
 * path of a non-empty PDF where the engine writes. The file is not proven to
 * be this run's: an earlier build's PDF in a reused output directory also
 * counts. Its log lines take the caller's channel.
 *
 * The compiler runs in the session's workspace root and, when
 * `texra.latex.includeWorkspaceInTexinputs` is on, searches it. The build
 * directory and the engine log are absolute paths (run storage, a build
 * folder, an external file) and go through the process `FileSystem`.
 *
 * A missing latexmk falls back to pdflatex; a missing pdflatex, and every
 * build that wrote no PDF, fails with {@link LatexBuildFailed}. The log
 * line of a failed build holds {@link LOG_TAIL_LINES} of the engine's log, in
 * the message rather than a `data` annotation because the sink bounds an
 * annotation to 2000 characters.
 */
export const compileLatex2Pdf = Effect.fn('compileLatex2Pdf')(function* (
  latexLocation: FileLocation,
  roots: Pick<WorkspaceRoots, 'workspace' | 'config'>,
  outputDirectory: string,
): Effect.fn.Return<
  string,
  LatexBuildFailed,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  const fs = yield* FileSystem.FileSystem;
  const workspaceRoot = roots.workspace;
  const latexFile = latexLocation.absolutePath;
  // The compiler's cwd is the workspace root: a session with no folder open
  // has nowhere to run it.
  if (workspaceRoot === undefined) {
    return yield* new LatexBuildFailed({ message: NO_PROJECT_FOLDER });
  }
  // Both engine outputs are named after the source with the source's own
  // extension removed (.tex/.ltx/.latex are all compilable, per isLatexFile),
  // so one stem owns both the `.log` we read back and the `.pdf` we report.
  const outputStem = path.join(
    outputDirectory,
    path.basename(latexFile, path.extname(latexFile)),
  );

  const failed = Effect.fnUntraced(function* (reason: string) {
    const tail = yield* readCompileLogTail(`${outputStem}.log`);
    yield* Effect.logError(
      `LaTeX build failed for ${latexFile}: ${reason}\n${tail}`,
    );
    return yield* new LatexBuildFailed({
      message: `LaTeX build failed for ${latexFile}. See the LaTeX log in ${outputDirectory} for details.`,
    });
  });

  const compile = Effect.gen(function* () {
    yield* fs.makeDirectory(outputDirectory, { recursive: true });

    // TeX resolves relative `\input{…}` / `\bibliography{…}` against the
    // compiler's cwd and TEXINPUTS, not the main file's location, so the
    // file's own folder goes on the search path: a document compiled into
    // another build directory still resolves `\input{preamble}`,
    // `\input{figures/…}` and its bibliography.
    const documentDir = path.dirname(latexFile);

    const tikzInputDirectory = Settings.get(
      roots.config,
      TIKZ_INPUT_DIRECTORY_SETTING,
    );
    const includeWorkspace = Settings.get(
      roots.config,
      INCLUDE_WORKSPACE_IN_TEXINPUTS_SETTING,
    );
    const env = yield* latexInputEnv(
      documentDir,
      includeWorkspace ? workspaceRoot : undefined,
      tikzInputDirectory,
    );
    for (const [key, value] of Object.entries(env)) {
      yield* Effect.logDebug(`Setting ${key} to: ${value}`);
    }

    const pdflatexArgs = [
      '-interaction=nonstopmode',
      `-output-directory=${outputDirectory}`,
      latexFile,
    ];

    const latexmkArgs = ['-pdf', '-f', ...pdflatexArgs];

    // Interrupting the compile stops the engine and the passes latexmk
    // handed to its pdflatex/bibtex/biber children: the fiber's interruption
    // is what aborts the spawn, so nothing threads a signal through.
    const runEngine = (tool: LatexCompiler, args: string[]) =>
      runTool(tool, args, { cwd: workspaceRoot, env });

    // A missing latexmk falls back to pdflatex; a missing pdflatex names
    // itself and how to install it. A run that did not succeed is answered
    // by the engine's log, even when latexmk's `-f` left a PDF behind.
    yield* runEngine('latexmk', latexmkArgs).pipe(
      Effect.catchTag('ToolMissing', () =>
        Effect.logWarning(
          'latexmk not found, falling back to single-pass pdflatex: ' +
            'bibliography, cross-references, and index may be incomplete',
        ).pipe(Effect.andThen(runEngine('pdflatex', pdflatexArgs))),
      ),
    );

    // The exit code is not the PDF: a document with no pages exits 0 and
    // writes none, so success is a non-empty file where the engine writes.
    const pdfPath = `${outputStem}.pdf`;
    const written = yield* statIfPresent(fs, pdfPath);
    if (written?.type === 'File' && Number(written.size) > 0) {
      yield* Effect.logDebug(`Successfully compiled ${latexFile}`);
      return pdfPath;
    }
    return yield* failed(`the engine finished but wrote no PDF at ${pdfPath}`);
  });

  return yield* compile.pipe(
    Effect.catchTags({
      ToolMissing: (missing) =>
        Effect.fail(
          new LatexBuildFailed({
            message: `Cannot preview ${latexFile}: ${missing.message}`,
          }),
        ),
      ToolRunFailed: (run) => failed(run.message),
      PlatformError: (error) => failed(error.message),
    }),
  );
});
