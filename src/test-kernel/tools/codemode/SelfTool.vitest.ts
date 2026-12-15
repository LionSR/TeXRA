/**
 * A script's `self()` children under what their calls name, over a real
 * store on the validation model (`GOLDEN-LIMITS`, `validationModel.ts`): one
 * script whose first child passes its spend cap on its first reply and is
 * never answered again, and whose second is a fork on a named model, under
 * a cap it never reaches.
 *
 * Failure modes:
 * - a child past its `maxCostUsd` runs on (here, forever), or its
 *   call rejects while the run is left without a stop and an end;
 * - the script's `await` rejects under another name than `BudgetExceeded`;
 * - a child that stays under its cap is stopped, or its call never returns;
 * - `self()` drops `model`, and the child runs on its caller's.
 */
import { layer } from '@effect/vitest';
import { Effect, Schema } from 'effect';
import { assert, describe, expect } from 'vitest';

import { rootRun } from '@agent/runtime/rootLaunch';
import {
  AgentConfigSchema,
  generateRunId,
  type RunId,
} from '@texra-ai/worldline/schemas';
import {
  persistentTestSession,
  REAL_RUN_TIMEOUT,
  type StoredRow,
  storedRows,
  untilStored,
  VALIDATION_MODEL_ID,
  validationHost,
} from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';

/** The model the script's second `self()` call names. */
const NAMED_MODEL = 'openai/gpt-6.1-sol';

const decodeRow = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({
      outcome: Schema.optional(Schema.String),
      reason: Schema.optional(Schema.String),
      config: Schema.optional(
        Schema.Struct({ model: Schema.optional(Schema.String) }),
      ),
      payload: Schema.optional(
        Schema.Struct({
          result: Schema.optional(
            Schema.Struct({ value: Schema.optional(Schema.Unknown) }),
          ),
        }),
      ),
    }),
  ),
);

/** The decoded rows of `type` that `runId` stored, in commit order. */
const rowsOf = (rows: readonly StoredRow[], runId: string, type: string) =>
  rows
    .filter((row) => row.run === runId && row.type === type)
    .map((row) => decodeRow(row.data));

describe("a script's self() children", { timeout: REAL_RUN_TIMEOUT }, () => {
  layer(SessionGraph.hosted, { excludeTestServices: true })((it) => {
    it.layer(validationHost('texra-self-limits-'))((it) => {
      it.effect(
        'stops one child at its spend cap and runs the other on its named model',
        () =>
          Effect.gen(function* () {
            const { roots } = yield* FakeHost;
            const session = yield* persistentTestSession();
            const root: RunId = generateRunId();
            yield* rootRun({
              runId: root,
              config: Schema.decodeUnknownSync(AgentConfigSchema)({
                label: 'golden_limits',
                system: 'GOLDEN-LIMITS: one script, two self() children.',
                tools: ['script', 'executions'],
                model: VALIDATION_MODEL_ID,
                instruction: 'Run the limits script.',
              }),
            }).pipe(Effect.provide(session));
            yield* untilStored(roots.storage, (rows) =>
              rows.some((row) => row.run === root && row.type === 'run.end'),
            );
            const rows = storedRows(roots.storage);
            const [capped, named] = rows
              .filter((row) => row.parent === root && row.type === 'run.start')
              .map((row) => row.run);
            assert(
              capped !== undefined && named !== undefined,
              'two children started',
            );

            expect(rowsOf(rows, capped, 'run.stop')).toMatchObject([
              { reason: 'cap' },
            ]);
            expect(rowsOf(rows, capped, 'run.end')).toMatchObject([
              { outcome: 'cancelled' },
            ]);
            const returned = rowsOf(rows, root, 'tool.result').map(
              (row) => row.payload?.result?.value,
            );
            expect(returned).toContainEqual({
              capped: 'BudgetExceeded',
              named: 'Named model answered.',
            });

            expect(
              rowsOf(rows, root, 'run.config').map((row) => row.config?.model),
            ).toStrictEqual([VALIDATION_MODEL_ID]);
            const models = rowsOf(rows, named, 'run.config').map(
              (row) => row.config?.model,
            );
            expect(new Set(models)).toStrictEqual(new Set([NAMED_MODEL]));
            expect(rowsOf(rows, named, 'run.end')).toMatchObject([
              { outcome: 'completed' },
            ]);
          }),
      );
    });
  });
});
