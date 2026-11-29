import { Effect, Schema } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  AgentConfigSchema,
  type AgentConfig,
  formatIssuesForDiagnostics,
  Rejected,
} from '@texra-ai/worldline/schemas';

/**
 * A fresh launch's configuration, decoded: what a launcher form, an action
 * or a command built. One that does not decode is the launch's rejection,
 * worded with its first issue and logged with that issue; nothing starts.
 * A persisted run resumes through `resumeRun` instead.
 */
export const decodeLaunchConfig = (
  config: unknown,
): Effect.Effect<AgentConfig, Rejected> =>
  Schema.decodeUnknownEffect(AgentConfigSchema)(config).pipe(
    Effect.catchTag('SchemaError', (error) => {
      const [first] = formatIssuesForDiagnostics(error);
      const reason = `Invalid configuration (${first?.path || 'unknown'}): ${first?.message ?? 'validation failed'}`;
      return Effect.logError(reason).pipe(
        Effect.annotateLogs({ data: error.issue }),
        withLogChannel('LaunchConfig'),
        Effect.andThen(Effect.fail(new Rejected({ reason }))),
      );
    }),
  );
