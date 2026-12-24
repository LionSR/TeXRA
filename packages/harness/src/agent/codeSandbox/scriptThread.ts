/**
 * Where a script runs: a thread that holds its realm and takes it from one
 * wait on the host to the next. What a script is, how its calls are answered
 * and when it has taken too long are the code sandbox's (`codeSandbox.ts`) and
 * the same on every thread.
 */
import { Context, Effect, Schema, type Scope } from 'effect';

import { ensureError } from '@utils/errors/errorMessage';

import {
  type ResultMessage,
  type ScriptInput,
  type StepReport,
  StepReportSchema,
} from './protocol';

/** The thread could not start, died, or sent a report that fails its decode. */
export class SandboxUnavailable extends Schema.TaggedError<SandboxUnavailable>()(
  'SandboxUnavailable',
  {
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `The code sandbox is unavailable: ${ensureError(this.cause).message}`;
  }
}

/** A step's report as it left the realm, with its guest values parsed. */
export const readReport = (
  raw: unknown,
): Effect.Effect<StepReport, SandboxUnavailable> =>
  Schema.decodeUnknownEffect(StepReportSchema)(raw).pipe(
    Effect.mapError(
      ({ message }) =>
        new SandboxUnavailable({
          cause: new Error(
            `A script's thread sent a malformed report: ${message}`,
          ),
        }),
    ),
  );

/**
 * One script's realm. It advances only inside a step, and one step at a time:
 * `begin` once, then a `deliver` for each result, each after the report of the
 * step before it. A report that carries an `end` is the last.
 */
export interface OpenScript {
  /** Evaluate the script and run it to its first wait. */
  readonly begin: Effect.Effect<StepReport, SandboxUnavailable>;
  /** Deliver one result and run the script to its next wait. */
  readonly deliver: (
    result: ResultMessage,
  ) => Effect.Effect<StepReport, SandboxUnavailable>;
}

/** What scripts run on. */
export class ScriptThread extends Context.Service<
  ScriptThread,
  {
    /** The memory one script may take, its engine included. */
    readonly heapBytes: number;
    /** A fresh realm for `script`, which ends with the scope, a step that is
     *  still running included. */
    readonly open: (
      script: ScriptInput,
    ) => Effect.Effect<OpenScript, SandboxUnavailable, Scope.Scope>;
  }
>()('@texra-ai/worldline/agent/ScriptThread') {}
