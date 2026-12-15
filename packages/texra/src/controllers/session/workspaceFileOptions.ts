import { Effect, Option, RegExp as EffectRegExp, Result } from 'effect';

import { readNormalizedFile } from '@texra-ai/worldline/node';
import { WorkspaceFs } from '@texra-ai/worldline/plugins';
import { FILE_HANDLING_RULES } from '@texra/common/files/fileHandlingRules';
import { getFileListConfig } from '@texra/common/files/fileListingRules';
import {
  sortedPaths,
  workspaceFiles,
} from '@texra/common/files/workspaceFileListing';
import { isInLatexComment } from '@texra/latex/latexParsingUtils';

/**
 * Reveal the first input or context file of the workspace that defines
 * `\label{label}`, read through the session's workspace view; `open` is the
 * host's verb, given the match's absolute path and 1-based line. `false`
 * when no file defines it or no workspace is open.
 *
 * A file that cannot be read is logged and skipped, and so is a match `open`
 * fails on, so a transient failure on one file falls through to another that
 * defines the same label. When the label was found but no match could be
 * opened, the last failure is the answer: a label that exists is never
 * reported missing.
 */
export const findLabelInWorkspace = Effect.fn(
  'workspaceFileOptions.findLabelInWorkspace',
)(function* <OpenError, OpenServices>(
  workspaceRoot: string | undefined,
  label: string,
  open: (
    absolutePath: string,
    line: number,
  ) => Effect.Effect<unknown, OpenError, OpenServices>,
) {
  if (!workspaceRoot) return false;
  // Every input is also a context file. Keep input matches first, then
  // search the remaining context files, with each group in path order.
  const paths = yield* sortedPaths(
    workspaceFiles(workspaceRoot, getFileListConfig('context'), 'follow'),
  );
  const { inputs = [], others = [] } = Object.groupBy(paths, (path) => {
    const lower = path.toLowerCase();
    return FILE_HANDLING_RULES.included.input.some((ext) => lower.endsWith(ext))
      ? 'inputs'
      : 'others';
  });
  const workspaceFs = yield* WorkspaceFs;
  const pattern = new RegExp(
    `\\\\label\\{${EffectRegExp.escape(label)}\\}`,
    'g',
  );
  const openAt = (file: string, line: number) =>
    workspaceFs
      .resolve(file)
      .pipe(Effect.flatMap((absolutePath) => open(absolutePath, line)));
  let unopened: Option.Option<Effect.Error<ReturnType<typeof openAt>>> =
    Option.none();
  for (const file of [...inputs, ...others]) {
    const content = yield* Effect.result(readNormalizedFile(workspaceFs, file));
    if (Result.isFailure(content)) {
      yield* Effect.logWarning(`Skipping ${file} in the label search`).pipe(
        Effect.annotateLogs({ data: content.failure }),
      );
      continue;
    }
    const text = content.success;
    // A commented-out `\label` is not a definition.
    const match = [...text.matchAll(pattern)].find(
      ({ index }) => !isInLatexComment(text, index),
    );
    if (!match) continue;
    const line = text.slice(0, match.index).split('\n').length;
    const opened = yield* Effect.result(openAt(file, line));
    if (Result.isSuccess(opened)) return true;
    yield* Effect.logWarning(
      `The match for ${label} in ${file} could not be opened`,
    ).pipe(Effect.annotateLogs({ data: opened.failure }));
    unopened = Option.some(opened.failure);
  }
  if (Option.isSome(unopened)) return yield* Effect.fail(unopened.value);
  return false;
});
