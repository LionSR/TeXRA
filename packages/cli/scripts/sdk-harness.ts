// Validation harness: an embedder of `@texra-ai/worldline` on the validation
// model, which prints what it saw as JSON lines. Built with the validator's
// bundle (`build-bundle.mjs --sdk-harness`), which carries the model; the
// program provides it beneath its sessions, as the CLI's runtime does, so
// the model's gate can open. Without it a run binds the provider's route.
//
//   node sdk-harness.js <workspace> <storageDir> inline <instruction>
//     Starts one run that names its own system text on an in-memory
//     session and prints the run's id, its result and the identity its
//     session view gives it.

import { Effect, Layer, Option, Stream } from 'effect';

import { Sessions } from '@texra-ai/worldline';
import { nodePlatform } from '@texra-ai/worldline/node';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { validationModelLayer } from '../src/runtime/models/validationModel';

const [workspace, storageDir, mode, argument] = process.argv.slice(2);
if (
  workspace === undefined ||
  storageDir === undefined ||
  argument === undefined
)
  throw new Error(
    'usage: sdk-harness <workspace> <storageDir> inline <instruction>',
  );

const print = (line: object): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(`${JSON.stringify(line)}\n`);
  });

const platform = nodePlatform({
  storageDir,
  workspaceDir: workspace,
});

const program = Effect.gen(function* () {
  const sessions = yield* Sessions;
  switch (mode) {
    case 'inline': {
      const session = yield* sessions.open(platform.roots);
      const run = yield* session.start({
        label: 'inline_echo',
        system: 'Say what you were shown.',
        instruction: argument,
        model: 'openai/gpt-5.6-sol',
      });
      const result = yield* run.result;
      const level = yield* Stream.runHead(session.view.changes);
      const identity = Option.getOrUndefined(level)?.runs.get(
        run.runId,
      )?.identity;
      return yield* print({ runId: run.runId, result, identity });
    }
    default:
      throw new Error(`unknown mode: ${String(mode)}`);
  }
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: harnessBuiltins,
      // An embedder names its own app: the harness and llm name none.
      client: { name: 'SDK harness', id: 'sdk-harness' },
    }).pipe(Layer.provide(validationModelLayer)),
  ),
);

await Effect.runPromise(program);
