/**
 * The workspace file listings both GUI hosts share: the input files of one
 * workspace, and the label search over the input and context files. Each is
 * listed by one shared walk (`listWorkspaceFiles`), so both hosts list the
 * same files for the same folder.
 */
import { Effect, Option, RegExp as EffectRegExp, Result } from 'effect';

import { readNormalizedFile } from '@texra-ai/worldline/node';
import { WorkspaceFs } from '@texra-ai/worldline/plugins';
import { getFileListConfig } from '@texra/common/files/fileListingRules';
import { listWorkspaceFiles } from '@texra/common/files/workspaceFileListing';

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
  const [inputs, contexts] = yield* listWorkspaceFiles({
    root: workspaceRoot,
    configs: [getFileListConfig('input'), getFileListConfig('context')],
    links: 'follow',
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
  for (const file of new Set([...inputs.files, ...contexts.files])) {
    const content = yield* Effect.result(readNormalizedFile(workspaceFs, file));
    if (Result.isFailure(content)) {
      yield* Effect.logWarning(`Skipping ${file} in the label search`).pipe(
        Effect.annotateLogs({ data: content.failure }),
      );
      continue;
    }
    const text = content.success;
    // A `\label` after an unescaped `%` on its line is commented out, not a
    // definition.
    const match = [...text.matchAll(pattern)].find(
      ({ index }) =>
        !/(?<!\\)(?:\\\\)*%/.test(
          text.slice(text.lastIndexOf('\n', index) + 1, index),
        ),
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

/** The files of the workspace a program can take as input. */
export const workspaceInputFiles = Effect.fn(
  'workspaceFileOptions.workspaceInputFiles',
)(function* (workspaceRoot: string | undefined) {
  if (!workspaceRoot) return [];
  const [inputs] = yield* listWorkspaceFiles({
    root: workspaceRoot,
    configs: [getFileListConfig('input')],
    links: 'follow',
  });
  return inputs.files;
});
