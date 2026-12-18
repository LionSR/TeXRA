// Node imports
import * as path from 'node:path';

// External imports
import { Effect, FileSystem } from 'effect';

// Local imports
import {
  WorkspaceFs,
  Settings,
  type SettingsStores,
} from '@texra-ai/worldline/plugins';
import { envVar } from '@texra-ai/llm';
import { statIfPresent } from '@texra-ai/worldline/node';
import {
  splitContentLines,
  type FileLocation,
} from '@texra-ai/worldline/schemas';
import { SUPPORTED_LATEX_COMPILERS } from '@texra/shared/constants/latexToolchain';
import { runTool, type ToolMissing } from '@texra/utils/system/toolChecks';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import {
  INCLUDE_WORKSPACE_IN_TEXINPUTS_SETTING,
  TIKZ_INPUT_DIRECTORY_SETTING,
} from '@texra/shared/settings/texraSettings';

// Raw tail, no TeX-log parsing -- a deliberate choice:
// tex compile logs are noisy and heuristic parsing is a losing game, so every
// caller gets the same last-N-lines excerpt an LLM or a human can read as-is.
const LOG_TAIL_LINES = 200;

/** Options for {@link compileLatex2Pdf}; every caller is TypeScript, so the
 *  type is the check. */
interface LaTeXCompileOptions {
  readonly outputDirectory?: string;
  /** The engine to drive: latexmk unless named. */
  readonly compiler?: (typeof SUPPORTED_LATEX_COMPILERS)[number];
}

/**
 * Read the tail of the `.log` file a LaTeX engine drops next to its output.
 * Shared by every {@link compileLatex2Pdf} caller so a failed compile always
 * comes with enough context to act on, not just a boolean.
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
): string | undefined {
  const D = path.delimiter;
  const prefix = prependPaths
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(D);
  if (!prefix) return undefined;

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
  const texInputs = buildKpathseaSearchPath(texInputParts, tex);
  const bibInputs = buildKpathseaSearchPath(bibSearchParts, bib);
  const bstInputs = buildKpathseaSearchPath(bibSearchParts, bst);
  return {
    ...(texInputs && { TEXINPUTS: texInputs }),
    ...(bibInputs && { BIBINPUTS: bibInputs }),
    ...(bstInputs && { BSTINPUTS: bstInputs }),
  };
});

/**
 * Result of a {@link compileLatex2Pdf} attempt. A discriminated union on `ok`
 * so the type system guarantees {@link LOG_TAIL_LINES}'s worth of the
 * engine's `.log` file tail is present whenever compilation fails, and the
 * path of a non-empty PDF where the engine writes whenever it succeeds —
 * instead of every caller re-deriving that path, or checking the file, its
 * own way. The file is not proven to be this run's: an earlier build's PDF
 * in a reused output directory also reads as success.
 */
type CompileLatex2PdfResult =
  | { ok: true; pdfPath: string }
  | { ok: false; logTail: string };

/**
 * Compile a LaTeX file to PDF.
 *
 * The compiler runs in the session's workspace root and, when
 * `texra.latex.includeWorkspaceInTexinputs` is on, searches it: the root is
 * the {@link WorkspaceFs} in context, and the two LaTeX settings come from
 * `stores`, that same session's setting slots held as data, so a compile
 * never reads whichever roots the calling fiber happens to carry. The build
 * directory and the engine log are absolute paths (run storage, a build
 * folder, an external file) and go through the process `FileSystem`.
 *
 * @param latexLocation FileLocation for the LaTeX file
 * @param stores The session's setting slots
 * @param options Compilation options; its lines take the caller's log channel
 * @returns `{ ok: true, pdfPath } | { ok: false, logTail }` -- `pdfPath` is the
 * absolute path of a non-empty PDF where the engine writes (an earlier
 * build's in a reused output directory counts); `logTail` is always
 * populated on failure, including an exit 0 that left no PDF.
 * Fails with `ToolMissing` when no engine it drives is installed: a missing
 * latexmk falls back to pdflatex, and a missing pdflatex is that failure.
 */
export const compileLatex2Pdf = Effect.fn('compileLatex2Pdf')(function* (
  latexLocation: FileLocation,
  stores: SettingsStores,
  options: LaTeXCompileOptions = {},
): Effect.fn.Return<
  CompileLatex2PdfResult,
  ToolMissing,
  FileSystem.FileSystem | WorkspaceFs | ChildProcessSpawner
> {
  const { outputDirectory, compiler = 'latexmk' } = options;
  const fs = yield* FileSystem.FileSystem;
  const workspaceRoot = (yield* WorkspaceFs).root;
  const latexFile = latexLocation.absolutePath;
  const outDir = outputDirectory ?? path.dirname(latexFile);
  // Both engine outputs are named after the source with the source's own
  // extension removed (.tex/.ltx/.latex are all compilable, per isLatexFile),
  // so one stem owns both the `.log` we read back and the `.pdf` we report.
  const outputStem = path.join(
    outDir,
    path.basename(latexFile, path.extname(latexFile)),
  );

  const failed = Effect.fnUntraced(function* (message: string) {
    yield* Effect.logError(`Error compiling LaTeX: ${message}`);
    const tail = yield* readCompileLogTail(`${outputStem}.log`);
    return {
      ok: false,
      logTail: `Error compiling LaTeX: ${message}\n\n${tail}`,
    } as const;
  });

  const compile = Effect.gen(function* () {
    yield* fs.makeDirectory(outDir, { recursive: true });

    // TeX resolves relative `\input{…}` / `\bibliography{…}` against the
    // compiler's cwd and TEXINPUTS, not the main file's location, so the
    // file's own folder goes on the search path: a document compiled into
    // another build directory still resolves `\input{preamble}`,
    // `\input{figures/…}` and its bibliography.
    const documentDir = path.dirname(latexFile);

    const tikzInputDirectory = yield* Settings.get(
      stores,
      TIKZ_INPUT_DIRECTORY_SETTING,
    );
    const includeWorkspace = yield* Settings.get(
      stores,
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

    // The compiler's cwd is the workspace root: a session with no folder open
    // has nowhere to run it.
    if (workspaceRoot === undefined) {
      return yield* failed('No workspace path found');
    }

    const pdflatexArgs = [
      '-interaction=nonstopmode',
      `-output-directory=${outDir}`,
      latexFile,
    ];

    const latexmkArgs = ['-pdf', '-f', ...pdflatexArgs];

    // Interrupting the compile stops the engine: the fiber's interruption is
    // what aborts the spawn, so nothing threads a signal through. latexmk
    // hands each pass to a pdflatex/bibtex/biber child, so its stop
    // signals the whole tree: a tracked-pid kill would stop latexmk
    // and leave its engine writing into the build directory. A lone pdflatex
    // has no children to reach, and the tree kill's detached spawn would move
    // it out of our process group, where a hard host kill no longer reaches
    // it, so it keeps the single-process form.
    const runEngine = (tool: 'latexmk' | 'pdflatex', args: string[]) =>
      runTool(tool, args, {
        cwd: workspaceRoot,
        env,
        killProcessTree: tool === 'latexmk',
      });
    const pdflatex = runEngine('pdflatex', pdflatexArgs);

    // A missing latexmk falls back to pdflatex; a missing pdflatex is the
    // caller's `ToolMissing`. A run that did not succeed is answered by the
    // engine's log, even when latexmk's `-f` left a PDF behind.
    const ran = yield* (
      compiler === 'latexmk'
        ? runEngine('latexmk', latexmkArgs).pipe(
            Effect.catchTag('ToolMissing', () =>
              Effect.logWarning(
                'latexmk not found, falling back to single-pass pdflatex: ' +
                  'bibliography, cross-references, and index may be incomplete',
              ).pipe(Effect.andThen(pdflatex)),
            ),
          )
        : pdflatex
    ).pipe(
      Effect.as(true),
      Effect.catchTag('ToolRunFailed', () => Effect.succeed(false)),
    );
    if (!ran) {
      return {
        ok: false,
        logTail: yield* readCompileLogTail(`${outputStem}.log`),
      } as const;
    }

    // The exit code is not the PDF: a document with no pages exits 0 and
    // writes none, so success is a non-empty file where the engine writes.
    const pdfPath = `${outputStem}.pdf`;
    const written = yield* statIfPresent(fs, pdfPath);
    if (written?.type === 'File' && Number(written.size) > 0) {
      yield* Effect.logDebug(`Successfully compiled ${latexFile}`);
      return { ok: true, pdfPath } as const;
    }
    return {
      ok: false,
      logTail: `The LaTeX engine finished but wrote no PDF at ${pdfPath}.\n\n${yield* readCompileLogTail(`${outputStem}.log`)}`,
    } as const;
  });

  return yield* compile.pipe(
    Effect.catchTags({
      PlatformError: (error) => failed(error.message),
      StateReadFailed: (error) => failed(error.message),
    }),
  );
});
