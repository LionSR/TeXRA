/**
 * What a launch checks before its run exists: a miss is a `LaunchRefused`, so
 * no run is registered for a launch that cannot run.
 */
import * as path from 'node:path';

import { Effect, Result } from 'effect';

import { selectModel } from '@texra-ai/llm';
import { unknownModelSentence } from '@model/computeModelOptions';
import { LaunchRefused } from '@common/errors/agentErrors';
import {
  HARNESS_INSTRUCTION_KEY,
  ToolError,
  type AgentConfig,
} from '@shared/schemas';
import { mcpServerOfToolName } from '@shared/tools/toolDisplayName';
import { pluralize } from '@utils/text/stringUtils';
import { SessionRoots } from '@platform/workspaceRoots';
import type { ToolEnv } from '@tools/core/ToolTypes';
import { ToolRegistry } from '@tools/toolTable';

/**
 * Check a launch's declared tools against this build's table, and its model.
 */
export const validateLaunch = Effect.fn('validateLaunch')(function* (
  config: AgentConfig,
) {
  // A plugin switched off withholds its tools at the step instead.
  const table = yield* ToolRegistry;
  const unknown = config.tools.filter(
    (name) => !table.get(name) && mcpServerOfToolName(name) === undefined,
  );
  if (unknown.length > 0)
    return yield* new LaunchRefused({
      message: `Run '${config.label}' declares ${pluralize(unknown.length, 'a tool', 'tools')} this build does not have: ${unknown.join(', ')}.`,
    });
  if (selectModel(config.model)) return;
  const message = unknownModelSentence(config.model);
  return yield* new LaunchRefused({
    message,
    notice: {
      event: 'requestShowInstruction',
      payload: {
        key: HARNESS_INSTRUCTION_KEY.MODEL_NOT_RECOGNIZED,
        message,
      },
    },
  });
});

/** A launch's working directory, trimmed: absolute when given. */
export function parseWorkingDirectory(
  raw: string | null | undefined,
): Result.Result<string | undefined, ToolError> {
  const trimmed = raw?.trim() || undefined;
  if (trimmed && !path.isAbsolute(trimmed)) {
    return Result.fail(
      new ToolError(
        `working_directory must be an absolute path, got: ${trimmed}`,
      ),
    );
  }
  return Result.succeed(trimmed);
}

/** Where a run of `config` works, decided once at its launch. */
export const launchEnv = Effect.fn('launchEnv')(function* (
  config: AgentConfig,
): Effect.fn.Return<ToolEnv, ToolError, SessionRoots> {
  const workingDirectory = yield* Effect.fromResult(
    parseWorkingDirectory(config.workingDirectory),
  );
  const roots = yield* SessionRoots;
  return { roots, workingDirectory, cwd: workingDirectory ?? roots.workspace };
});
