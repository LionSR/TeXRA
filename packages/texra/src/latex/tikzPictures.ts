// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Iterable, Result } from 'effect';

// Local imports - log
import {
  withLogChannel,
  Settings,
  type SettingsStores,
  WorkspaceFs,
  pathToLocationIn,
} from '@texra-ai/worldline/plugins';

// Local imports - latex utils
import { readUncommentedLatex } from './latexParsingUtils';
import { compileLatex2Pdf } from './texTools';
import { LATEX_COMMANDS_CHANNEL as CHANNEL } from './latexLogging';
import type { FileLocation } from '@texra-ai/worldline/schemas';
import { TIKZ_TEMPLATE_SETTING } from '@texra/shared/settings/texraSettings';
import { LATEX_BUILD_DIRECTORY } from '@texra/common/files/fileHandlingRules';

/**
 * The template's one placeholder. The template is a setting a project's
 * config file can answer, so it is text with a hole, never a program: the
 * rest is LaTeX, where `{#1}` is a macro argument.
 */
const TIKZ_PLACEHOLDER = /\{\{\s*tikzpicture\s*\}\}/g;

/**
 * Create a standalone LaTeX file for a TikZ picture
 * @param template The `texra.latex.tikzTemplate` the picture is put into
 * @param buildDir Absolute build directory path
 * @param workspaceRoot The session's workspace root the file is located in
 * @returns FileLocation of created LaTeX file
 */
const createStandalone = Effect.fn('tikzPictures.createStandalone')(function* (
  template: string,
  tikzpictures: string,
  stem: string,
  buildDir: string,
  workspaceRoot: string | undefined,
) {
  const fs = yield* FileSystem.FileSystem;
  // A replacer function, so a `$` in the picture is not a pattern.
  const standaloneContent = template.replaceAll(
    TIKZ_PLACEHOLDER,
    () => tikzpictures,
  );

  const texLocation = pathToLocationIn(
    workspaceRoot,
    path.join(buildDir, `${stem}.tex`),
  );

  yield* fs.writeFileString(texLocation.absolutePath, standaloneContent);
  yield* Effect.logDebug(
    `Created standalone LaTeX file: ${texLocation.absolutePath}`,
  );

  return texLocation;
}, withLogChannel(CHANNEL));

/**
 * Extract TikZ pictures with their labels from a LaTeX file
 * @returns Array of [label, tikzpictures] tuples
 */
export const extractTikzPictures = Effect.fn('tikzPictures.extract')(function* (
  latexFile: FileLocation,
) {
  // A commented-out figure is not compiled.
  const content = yield* readUncommentedLatex(latexFile.absolutePath);

  // Match each figure block first, then inspect labels inside the block. This
  // prevents an unlabeled figure from consuming a later figure's label.
  const figurePattern =
    /\\begin\{(figure\*?)\}(?:\[[^\]]*\])?([\s\S]*?)\\end\{\1\}/g;
  const labelPattern = /\\label\{([^}]*)\}/;
  const tikzPattern = /\\begin{tikzpicture}.*?\\end{tikzpicture}/gs;

  const labeledTikzPictures: [string, string[]][] = [];

  for (const figureMatch of content.matchAll(figurePattern)) {
    const figureContent = figureMatch[2];
    const label = labelPattern.exec(figureContent)?.[1];
    if (!label) {
      continue;
    }

    const tikzMatches = [...figureContent.matchAll(tikzPattern)].map(
      (match) => match[0],
    );

    if (tikzMatches.length > 0) {
      labeledTikzPictures.push([label, tikzMatches]);
      yield* Effect.logDebug(`Found TikZ picture with label: ${label}`);
    }
  }

  return labeledTikzPictures;
}, withLogChannel(CHANNEL));

/**
 * Compile the TikZ pictures {@link extractTikzPictures} found in a LaTeX file
 * @param latexFile Location of the LaTeX file
 * @param labeledTikzPictures What {@link extractTikzPictures} returned for it
 * @param stores The session's setting slots: the TikZ template and the
 *   compile's LaTeX settings. The products are located in the workspace of
 *   the {@link WorkspaceFs} in context.
 * @returns Array of FileLocations for compiled PDF files
 */
export const compileTikzPictures = Effect.fn('tikzPictures.compile')(function* (
  latexFile: FileLocation,
  labeledTikzPictures: readonly (readonly [string, readonly string[]])[],
  stores: SettingsStores,
) {
  const fs = yield* FileSystem.FileSystem;
  const workspaceRoot = (yield* WorkspaceFs).root;
  // `<dir>/build/<stem>`: the pictures of each file in a folder of their own.
  const buildDir = path.join(
    path.dirname(latexFile.absolutePath),
    LATEX_BUILD_DIRECTORY,
    path.parse(latexFile.absolutePath).name,
  );

  yield* fs.makeDirectory(buildDir, { recursive: true });

  const template = yield* Settings.get(stores, TIKZ_TEMPLATE_SETTING);
  // A label is free text (`fig:overview`, `fig/overview`); a file name is
  // not, and `:` names a stream of another file on Windows. Two pictures
  // that come to one name (`fig:a` and `fig_a`, or the first of two under
  // `fig` and the one under `fig_a`) are told apart by a number.
  const stems = new Set<string>();
  const stemOf = (name: string): string => {
    const base = name.replaceAll(/[^\w.-]/g, '_');
    let stem = base;
    for (let count = 2; stems.has(stem); count += 1) stem = `${base}_${count}`;
    stems.add(stem);
    return stem;
  };
  const jobs = Iterable.flatMap(labeledTikzPictures, ([label, pictures]) =>
    Iterable.map(pictures, (picture, index) => ({
      // Several pictures under one label are lettered a, b, c….
      stem: stemOf(
        pictures.length > 1
          ? `${label}_${String.fromCharCode(97 + index)}`
          : label,
      ),
      picture,
    })),
  );
  return yield* Effect.filterMapEffect(
    jobs,
    Effect.fnUntraced(function* ({ stem, picture }) {
      const texLocation = yield* createStandalone(
        template,
        picture,
        stem,
        buildDir,
        workspaceRoot,
      );
      const compiled = yield* compileLatex2Pdf(texLocation, stores, {
        compiler: 'pdflatex',
      });
      // These two logs are channeled inline rather than via an `Effect.fn`
      // aspect: `compileLatex2Pdf` above logs without a channel so it takes
      // the caller's, and an aspect here would re-channel its lines.
      if (!compiled.ok) {
        yield* Effect.logWarning(
          `Failed to compile TikZ picture ${texLocation.absolutePath}:\n${compiled.logTail}`,
        ).pipe(
          Effect.annotateLogs({
            data: {
              texFile: texLocation.absolutePath,
              logTail: compiled.logTail,
            },
          }),
          withLogChannel(CHANNEL),
        );
        return Result.failVoid;
      }
      yield* Effect.logDebug(`Successfully compiled: ${compiled.pdfPath}`).pipe(
        withLogChannel(CHANNEL),
      );
      return Result.succeed(pathToLocationIn(workspaceRoot, compiled.pdfPath));
    }),
  );
});
