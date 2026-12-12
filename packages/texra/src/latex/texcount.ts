import { Array as Arr, Effect, Result } from 'effect';

import { runTool } from '@texra/utils/system/toolChecks';
import { LATEX_COMMANDS_CHANNEL as CHANNEL } from './latexLogging';
import {
  documentClass,
  loadedPackages,
  readUncommentedLatex,
} from './latexParsingUtils';
import { withLogChannel, pathToLocationIn } from '@texra-ai/worldline/plugins';

const CHINESE_PACKAGES = [
  'xeCJK',
  'ctexart',
  'ctex',
  'CJK',
  'ctexrep',
  'ctexbook',
];

export type TexcountMode = 'separate' | 'include';

/**
 * Count the words in one workspace-relative LaTeX file with `texcount`,
 * succeeding with texcount's raw report. Fails with why: the file could not
 * be read, texcount is not installed (`ToolMissing`) or its run failed
 * (`ToolRunFailed`); the command that asked shows it. The caller passes a
 * LaTeX file (the editor command's guard checks the active one). The
 * subprocess is cancelled by the fiber's own interruption, which `runTool`
 * carries into the spawn, so no caller threads a signal in.
 */
export const getTeXCount = Effect.fn('texcount.getTeXCount')(function* (
  workspaceRoot: string | undefined,
  filePath: string,
  mode: TexcountMode,
) {
  const absolutePath = pathToLocationIn(workspaceRoot, filePath).absolutePath;
  // The read is also the check that the file is there.
  const content = yield* readUncommentedLatex(absolutePath);
  const chinese = [...loadedPackages(content), documentClass(content)].some(
    (name) => name !== undefined && CHINESE_PACKAGES.includes(name),
  );
  const report = yield* runTool(
    'texcount',
    [
      ...(mode === 'include' ? ['-inc'] : []),
      ...(chinese ? ['-ch-only'] : []),
      filePath,
    ],
    // The file argument is workspace-relative, so the root the caller
    // counted for is also the directory texcount resolves it against.
    { cwd: workspaceRoot },
  );
  yield* Effect.logInfo(`TeX Count Results for ${filePath}:\n${report}`);
  return report;
}, withLogChannel(CHANNEL));

interface TeXCountStat {
  label: string;
}

/** Headline stats extracted from texcount's raw text report, in display order. */
const TEXCOUNT_STAT_PATTERNS: readonly [RegExp, string][] = [
  [/Words in text:\s*(\d+)/, 'Text: $1 words'],
  [/Words in headers:\s*(\d+)/, 'Headers: $1'],
  [/Words in float captions:\s*(\d+)/, 'Captions: $1'],
  [/Number of inline math:\s*(\d+)/, 'Inline math: $1'],
  [/Number of displayed math:\s*(\d+)/, 'Display math: $1'],
];

/** Parse texcount's raw text output into the headline stats it reports. */
export function parseTeXCountStats(output: string): TeXCountStat[] {
  return Arr.filterMap(TEXCOUNT_STAT_PATTERNS, ([pattern, template]) => {
    const match = output.match(pattern);
    return match
      ? Result.succeed({ label: template.replace('$1', match[1]) })
      : Result.failVoid;
  });
}
