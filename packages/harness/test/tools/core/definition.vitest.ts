/**
 * What `defineTool`'s log keeps of a tool body's crash; the dispatch writes
 * what the model reads of it.
 */
import { it } from '@effect/vitest';
import { Effect, Exit, Schema } from 'effect';
import { describe, expect } from 'vitest';

import { defineTool } from '@texra-ai/worldline/plugins';
import { effectDiagnosticsLayer } from '@texra-ai/worldline/node';

import { captureLogEntries } from '@test/support/logSinkCapture';

describe('defineTool', () => {
  // Failure mode: a bug inside a tool's body (a defect, not the tool's own
  // `ToolError`) reached the model as a failed call and nothing else: the
  // cause was in no log, so the bug read as the model's mistake.
  it.effect('logs a defect inside a tool body before the model reads it', () =>
    Effect.gen(function* () {
      const capture = yield* captureLogEntries;
      const tool = defineTool({
        name: 'crashes',
        description: 'A tool whose body has a bug.',
        schema: Schema.Struct({}),
        execute: () => Effect.die(new TypeError('x is not a function')),
      });

      const exit = yield* tool
        .call({})
        .pipe(Effect.exit, Effect.provide(effectDiagnosticsLayer('Trace')));

      expect(Exit.hasDies(exit)).toBe(true);
      expect(capture.has('WARN', 'tools', 'crashed')).toBe(true);
    }),
  );
});
