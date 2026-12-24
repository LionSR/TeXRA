/**
 * Shared input-field schemas and attachment validation for delegation tools.
 */

// Node imports
import * as path from 'node:path';

// Third-party imports
import {
  Effect,
  FileSystem,
  Option,
  Result,
  Schema,
  SchemaGetter,
  SchemaIssue,
} from 'effect';

// Local imports
import { resolveOwnRunFile } from '@agent/storage/ownRunFile';
import { runStorageLocationUnder } from '@common/storage/storageLayout';
import { SessionRoots } from '@platform/workspaceRoots';
import { SpendCapUsdSchema, ToolError, type RunId } from '@shared/schemas';
import type {
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { parseWorkingDirectory } from '@agent/runtime/AgentLaunchContext';
import { errorResult } from '@tools/core/result';
import type { ToolEnv } from '@tools/core/ToolTypes';
import {
  resolveToolPath,
  type ToolPathResolution,
} from '@tools/pathResolution';
import type { ToolRegistry } from '@tools/toolTable';
import {
  nullishWithDefault,
  optionalInput,
  timeoutMsField,
} from '@tools/core/inputSchema';
import { realPathIfPresent } from '@utils/files/fsEntryExists';
import { formatError } from '@utils/errors/errorMessage';
import { relativeWithin } from '@utils/core/pathCore';

/**
 * The `working_directory` check: the path is an existing directory. It runs
 * in the tool's `execute`, since the field's schema is parsed once by the
 * tool facade and cannot read the file system.
 */
export const rejectUnusableWorkingDirectory = Effect.fn(function* (
  workingDirectory: string | undefined,
) {
  if (!workingDirectory) return null;
  const fs = yield* FileSystem.FileSystem;
  const stat = yield* Effect.result(fs.stat(workingDirectory));
  if (Result.isFailure(stat)) {
    return errorResult(
      `working_directory must be an existing directory: ${stat.failure.message}`,
    );
  }
  if (stat.success.type !== 'Directory') {
    return errorResult(
      `working_directory must be a directory: ${workingDirectory}`,
    );
  }
  return null;
});
/**
 * Shared field for the `working_directory` parameter on delegation tools.
 * Validates and normalizes in one step so downstream code always receives the
 * canonical `string | undefined` value — no trimming or absolute-path checks
 * needed at the call site.
 */
const workingDirectoryField = optionalInput(
  Schema.String,
  'Absolute path of an existing directory for the new run, such as a project copy or git worktree you created. Its tool calls use this directory as their root. Defaults to your own working directory.',
).pipe(
  Schema.decodeTo(Schema.optional(Schema.String), {
    decode: SchemaGetter.transformOptionalEffect((value) => {
      // The path's existence is not checked here: this runs on the tool
      // facade's one decode of a static schema, before any call exists.
      // `rejectUnusableWorkingDirectory` checks it in `execute`.
      const parsed = parseWorkingDirectory(Option.getOrUndefined(value));
      return Result.isSuccess(parsed)
        ? Effect.succeed(Option.some(parsed.success))
        : Effect.fail(
            new SchemaIssue.InvalidValue(
              { message: parsed.failure.message },
              value,
            ),
          );
    }),
    encode: SchemaGetter.passthrough(),
  }),
);

/** A list of file paths, empty when the call names none. */
export const fileList = (
  description: string,
): ReturnType<typeof nullishWithDefault<Schema.$Array<Schema.String>>> =>
  nullishWithDefault(Schema.Array(Schema.String), [], description);

/**
 * The fields every child launch takes, `self()` included: the directory the
 * child works in, the model it runs on, its card label, how long its call
 * waits for it (`awaitChild`, `childLaunch.ts`) and its spend cap
 * (`spendCap.ts`).
 */
export const CHILD_FIELDS = Object.freeze({
  working_directory: workingDirectoryField,
  model: optionalInput(
    Schema.String,
    'Model reference with an optional `@effort` suffix (`@low` … `@max`, `@none`). Defaults to your current model when available.',
  ),
  label: optionalInput(
    Schema.String,
    'Short name for the child, such as `proof checker`. The person and other agents see it in listings, messages and results. A name already taken in this conversation gets a number, and an unnamed child gets a name.',
  ),
  timeoutMs: timeoutMsField.annotate({
    description:
      'Time limit in milliseconds before stopping the child with `TimedOut`. Valid only for calls that wait, including one-shot runs.',
  }),
  maxCostUsd: optionalInput(
    SpendCapUsdSchema,
    'Spend cap in USD across the child and every run it starts. Reaching the cap stops them. Waiting calls reject with `BudgetExceeded`, while background children report it as their result.',
  ),
});

/** What a script's waiting call for a child can fail with. */
export const CHILD_REJECTIONS =
  'Waiting calls can reject with `AgentFailed`, `TimedOut`, `BudgetExceeded`, `Skipped`, `DuplicateCall` or `ModelUnavailable`.';

/** How agent and program calls deliver results in each run mode. */
export const CHILD_TIMING =
  'One-shot runs ignore `run_in_background` and always wait. Otherwise, direct calls run in the background. In scripts, set `run_in_background: true` to get `{ runId }` immediately. Background results arrive as follow-ups. Use `timeoutMs` only when waiting.';

/** The fields a `subagent` or `program` launch takes beside its own: those of
 *  every child, the call's reuse id, and whether a script waits. */
export const CALL_FIELDS = Object.freeze({
  ...CHILD_FIELDS,
  id: optionalInput(
    Schema.String,
    'Distinguishes otherwise identical calls. Completed calls are reused when a later call has the same prompt, options and files.',
  ),
  run_in_background: optionalInput(
    Schema.Boolean,
    'In scripts, set true to receive a follow-up instead of waiting. Defaults to false. Ignored in one-shot runs.',
  ),
});

/**
 * The spelling a child is handed for a file its caller named: the caller's
 * own root-relative one while both work in the workspace folder, where the
 * child's tools and the loop read it as the caller does, and the absolute
 * path otherwise, since a relative one would name another file there.
 */
export const handedPath = (
  env: ToolEnv,
  childDirectory: string | undefined,
  resolved: ToolPathResolution,
): string =>
  env.cwd === env.roots.workspace && (childDirectory ?? env.cwd) === env.cwd
    ? resolved.named
    : resolved.absolute;

/**
 * Resolve a call's input files as its file tools would, against the
 * directory the call works in. Each must exist: resolving its real path
 * fails for one that does not. A file in workspace storage must be the
 * calling run's own.
 */
export const resolveInvocationFileList = Effect.fn('resolveInvocationFileList')(
  function* (
    env: ToolEnv,
    childDirectory: string | undefined,
    parentId: RunId,
    label: string,
    files: readonly string[],
  ): Effect.fn.Return<
    { file: string; absolutePath: string }[],
    ToolError,
    | FileSystem.FileSystem
    | ToolRegistry
    | SessionLog
    | SessionViewAccess
    | RunHistory
    | SessionRoots
  > {
    const fs = yield* FileSystem.FileSystem;
    return yield* Effect.gen(function* () {
      const { storage } = env.roots;
      // Storage is created by the first store that writes to it, so a
      // session that has not written (an ephemeral one) may have none yet;
      // then no referenced file can lie under it.
      const storageRoot = yield* realPathIfPresent(fs, storage);
      const references = yield* Effect.forEach(
        files,
        Effect.fnUntraced(function* (file) {
          const resolved = yield* resolveToolPath(env, file);
          const absolutePath = resolved.absolute;
          const canonicalPath = yield* fs.realPath(absolutePath);
          const relative =
            storageRoot === undefined
              ? undefined
              : relativeWithin(storageRoot, canonicalPath);
          const storagePath =
            relative === undefined ? undefined : path.join(storage, relative);
          if (
            storagePath !== undefined &&
            runStorageLocationUnder(storage, storagePath) === undefined
          ) {
            return yield* new ToolError(
              `${file}; a file in workspace storage must be in this run's own storage.`,
            );
          }
          // Explicit run paths still pass the resolver's symlink rejection,
          // even when a workspace mirror points outside storage.
          const runStoragePath =
            runStorageLocationUnder(storage, absolutePath) !== undefined
              ? absolutePath
              : storagePath;
          return {
            file: handedPath(env, childDirectory, resolved),
            absolutePath: canonicalPath,
            runStoragePath,
          };
        }),
        { concurrency: 'unbounded' },
      );
      return yield* Effect.forEach(
        references,
        Effect.fnUntraced(function* ({ file, absolutePath, runStoragePath }) {
          if (runStoragePath !== undefined) {
            const output = yield* resolveOwnRunFile(parentId, runStoragePath);
            if (!output)
              return yield* new ToolError(
                `${runStoragePath}; pass a matching file option whose files still exist.`,
              );
          }
          return {
            file: runStoragePath === undefined ? file : absolutePath,
            absolutePath,
          };
        }),
        { concurrency: 'unbounded' },
      );
    }).pipe(
      Effect.mapError(
        (error) =>
          new ToolError(
            formatError(`The ${label} files could not be resolved`, error),
            { cause: error },
          ),
      ),
    );
  },
);
