/**
 * Codex Cloud tool: an OpenAI Codex agent that works in OpenAI's cloud
 * instead of on this computer.
 *
 * Codex Cloud owns the thread, its environment and every file in it. TeXRA
 * keeps the thread's id, which the delivery names, and continues the thread by
 * it; nothing the agent edits is copied back here.
 *
 * The Codex CLI is the client (`codex exec --cloud --json`), with its own
 * ChatGPT sign-in. The Codex SDK cannot pass `--cloud`, so this file starts the
 * CLI itself; it prints the same events, which codex.ts shows.
 *
 * What the CLI refuses with `--cloud` decides the tool's inputs: no reasoning
 * effort, sandbox, approval policy or MCP server can be set, and a continued
 * thread takes no model or environment.
 */

// Node imports
import { tmpdir } from 'node:os';

// Third-party imports
import {
  Effect,
  Fiber,
  Predicate,
  Result,
  Schema,
  SemVer,
  Stream,
} from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import type { ModelRef } from '@texra-ai/llm';
import {
  inheritedEnv,
  machineGit,
  probeVersion,
} from '@texra-ai/worldline/node';
import {
  asToolError,
  optionalInput,
  ToolError,
  type AgentTrace,
  type ToolEnv,
} from '@texra-ai/worldline/plugins';

// Local file imports
import { CodexCloudThreads } from './agentCliSessionStores';
import { agentCliModelOptions, agentCliRun } from './agentCliModel';
import { agentCliTool, namedThread, type AgentCliTurn } from './agentCliShared';
import { runStreamedTurn, type CodexThread } from './codex';
import { CODEX_MODEL_RULE, CODEX_MODELS } from './codexConfig';
import { findCodexBinaryPath } from './codexImport';

// Third-party type imports (import/order places these after local imports)
import type { ThreadEvent } from '@openai/codex-sdk';

// ============================================================================
// Schema
// ============================================================================

const CodexCloudInputSchema = Schema.Struct({
  prompt: Schema.String.annotate({
    description:
      'Instruction for the Codex Cloud agent. For a new thread, describe the task and what its answer must contain. For a continued one (thread_id set), describe the follow-up.',
  }),
  model: optionalInput(
    Schema.String,
    `OpenAI model reference without an effort suffix, for a new thread only. Current models are ${CODEX_MODELS.join(', ')}. Defaults to the model Codex Cloud is set to.`,
  ),
  environment: optionalInput(
    Schema.String,
    "ID of an environment the user saved in Codex Cloud, for a new thread only. Defaults to this project's GitHub repository.",
  ),
  thread_id: optionalInput(
    Schema.String,
    'Continue an existing Codex Cloud thread with a follow-up instruction, in its own environment and with its own model. Wait for the previous call on that thread to finish first.',
  ),
}).check(
  Schema.makeFilter((input) =>
    namedThread(input.thread_id) === undefined ||
    (!input.model && !input.environment)
      ? undefined
      : {
          path: ['thread_id'],
          issue:
            'a continued thread keeps its model and environment, so name neither with thread_id',
        },
  ),
);

type CodexCloudInput = typeof CodexCloudInputSchema.Type;

/** The tool's name, and the agent and driving tool its runs carry. */
const CODEX_CLOUD_AGENT_NAME = 'codex_cloud';

/** The model Codex Cloud is set to: what a launch that names none runs, and
 *  what a continued thread is labeled with, whose model only Codex knows. */
export const CODEX_CLOUD_DEFAULT_MODEL: ModelRef = 'openai/codex-cloud';

/** The models a person picks from. Codex Cloud takes no effort level. */
export const codexCloudModelOptions = Effect.sync(() => [
  { value: CODEX_CLOUD_DEFAULT_MODEL, label: 'Cloud default' },
  ...agentCliModelOptions(CODEX_MODELS, () => false),
]);

// ============================================================================
// The CLI
// ============================================================================

/** The first Codex CLI whose `exec` takes `--cloud`. */
const CLOUD_MIN_VERSION = SemVer.parseUnsafe('0.175.0');

/** The Codex CLI on this computer, or why it cannot reach Codex Cloud. */
export const findCodexCloudCli = Effect.gen(function* () {
  const binary = yield* findCodexBinaryPath();
  if (binary === undefined)
    return { problem: 'The Codex CLI was not found.' } as const;
  const { result } = yield* probeVersion([binary, '--version']);
  const version = SemVer.parse(/\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? '');
  if (Result.isFailure(version))
    return { problem: 'The Codex CLI did not state its version.' } as const;
  if (SemVer.isLessThan(version.success, CLOUD_MIN_VERSION))
    return {
      problem: `Codex CLI ${SemVer.format(version.success)} cannot start Codex Cloud agents; ${SemVer.format(CLOUD_MIN_VERSION)} or later can.`,
    } as const;
  return { binary } as const;
});

/** The `owner/name` of the GitHub repository `cwd`'s `origin` names, which is
 *  the project the CLI gives a thread that names no environment. Only those
 *  two parts are read: the address may hold a credential. */
const githubRepository = (cwd: string) =>
  machineGit(['remote', 'get-url', 'origin'], { cwd }).pipe(
    Effect.map(
      ({ stdout }) =>
        /[/@]github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(
          stdout.trim(),
        )?.[1],
    ),
    // Git is not installed, or the folder is gone: no repository to name.
    Effect.orElseSucceed(() => undefined),
  );

/** How much of the CLI's stderr the report of its failure quotes. */
const STDERR_TAIL_LIMIT = 2000;

/** One line of `--json` output. The CLI's events have no schema but the SDK's
 *  types, and the SDK reads its own CLI's lines unchecked too. */
const decodeEvent = (line: string) =>
  Effect.try({
    try: (): unknown => JSON.parse(line),
    catch: (cause) =>
      new ToolError(
        `The Codex CLI printed a line that is not an event: ${line.slice(0, 200)}`,
        { cause },
      ),
  }).pipe(
    Effect.filterOrFail(
      // cast: the SDK's own reading of the same line.
      (event): event is ThreadEvent =>
        Predicate.isObject(event) && Predicate.isString(event.type),
      () =>
        new ToolError(
          `The Codex CLI printed a line that is not an event: ${line.slice(0, 200)}`,
        ),
    ),
  );

/** Start the CLI for one turn, for as long as the scope is open. */
const openCloudThread = Effect.fn('codexCloud.openThread')(function* (launch: {
  readonly binary: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly prompt: string;
  readonly thread: string | undefined;
}) {
  const handle = yield* (yield* ChildProcessSpawner)
    .spawn(
      ChildProcess.make(launch.binary, launch.args, {
        cwd: launch.cwd,
        stdin: Stream.make(launch.prompt).pipe(Stream.encodeText),
        stdout: 'pipe',
        stderr: 'pipe',
        // Other providers' keys never reach the CLI or what it prints.
        env: yield* inheritedEnv('openai'),
        extendEnv: false,
        // On SIGINT the CLI stops the turn in the cloud before it exits.
        // SIGTERM ends only the CLI, and the cloud agent works on.
        killSignal: 'SIGINT',
        forceKillAfter: '5 seconds',
      }),
    )
    .pipe(Effect.mapError(asToolError));
  const stderr = yield* handle.stderr.pipe(
    Stream.decodeText(),
    Stream.runFold(
      () => '',
      (tail, text) => (tail + text).slice(-STDERR_TAIL_LIMIT),
    ),
    Effect.forkScoped,
  );
  // A lost connection or a missing sign-in prints no event, only this.
  const exited = Effect.gen(function* () {
    const code = yield* handle.exitCode;
    if (code === 0) return;
    const said = (yield* Fiber.join(stderr)).trim();
    return yield* new ToolError(
      [
        `The Codex CLI ended with exit code ${code}.`,
        said,
        ...(/sign in with chatgpt/i.test(said)
          ? ['Run `codex login` in a terminal and sign in with ChatGPT.']
          : []),
      ].join('\n'),
    );
  }).pipe(Effect.mapError(asToolError));
  let id = launch.thread ?? null;
  const events = yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.filter((line) => line.trim() !== ''),
    Stream.mapError(asToolError),
    Stream.mapEffect(decodeEvent),
    Stream.tap((event) =>
      Effect.sync(() => {
        if (event.type === 'thread.started') id = event.thread_id;
      }),
    ),
    Stream.concat(Stream.fromEffectDrain(exited)),
    Stream.toAsyncIterableEffect,
  );
  return {
    get id() {
      return id;
    },
    // The scope, not the signal, stops the CLI.
    runStreamed: () => Promise.resolve({ events }),
  } satisfies CodexThread;
});

// ============================================================================
// Tool
// ============================================================================

/** What the thread has to work on, as the launch receipt and the run say it. */
const cloudFiles = Effect.fn('codexCloud.files')(function* (
  input: CodexCloudInput,
  cwd: string,
) {
  if (namedThread(input.thread_id) !== undefined)
    return { line: 'The agent continues in the environment of its thread.' };
  if (input.environment)
    return {
      line: `The agent works in the saved environment ${input.environment}.`,
    };
  const repository = yield* githubRepository(cwd);
  return repository === undefined
    ? {
        line: "The agent has none of this project's files: the folder has no GitHub remote named origin, and no environment was chosen.",
        missing: true,
      }
    : {
        line: `The agent works from the GitHub repository ${repository}, without changes that are only on this computer.`,
      };
});

const prepareLaunch = Effect.fn('codexCloud.prepareLaunch')(function* (
  input: CodexCloudInput,
  env: ToolEnv,
) {
  const cli = yield* findCodexCloudCli.pipe(Effect.mapError(asToolError));
  if (cli.problem !== undefined) return yield* new ToolError(cli.problem);
  const thread = namedThread(input.thread_id);
  const run = input.model
    ? yield* agentCliRun({ model: input.model }, CODEX_MODEL_RULE)
    : undefined;
  if (run && input.model !== run.config.ref)
    return yield* new ToolError(
      `Codex Cloud sets the reasoning effort itself: name the model as ${run.config.ref}.`,
    );
  // A run with no folder must not hand Codex the repository this process
  // happened to start in.
  const cwd = env.cwd ?? tmpdir();
  const files = yield* cloudFiles(input, cwd);
  const spawner = yield* ChildProcessSpawner;
  const model = run?.config.ref ?? CODEX_CLOUD_DEFAULT_MODEL;
  return {
    modelRef: model,
    launchedLine: `Codex Cloud agent launched${run ? ` (model: ${model})` : ''}. ${files.line}`,
    turn: (logger: AgentTrace): Effect.Effect<AgentCliTurn, ToolError> =>
      Effect.gen(function* () {
        if (files.missing) logger.warn(files.line);
        else logger.info(files.line);
        const cloud = yield* openCloudThread({
          binary: cli.binary,
          args: [
            'exec',
            '--cloud',
            '--json',
            '--skip-git-repo-check',
            ...(input.environment ? [`--env=${input.environment}`] : []),
            ...(run ? [`--model=${run.config.id}`] : []),
            ...(thread === undefined ? [] : ['resume', '--', thread]),
            // The prompt is on stdin.
            '-',
          ],
          cwd,
          prompt: input.prompt,
          thread,
        });
        return yield* runStreamedTurn(cloud, input.prompt, logger).pipe(
          // A thread exists in Codex Cloud from the moment it is named, so a
          // turn that broke off here still says how to continue it.
          Effect.catch((error) =>
            cloud.id === null
              ? Effect.fail(error)
              : Effect.succeed({
                  response: '',
                  usage: null,
                  thread: cloud.id,
                  failure: error.message,
                }),
          ),
        );
      }).pipe(
        Effect.scoped,
        Effect.provideService(ChildProcessSpawner, spawner),
      ),
  };
});

/** Codex Cloud as a tool and as a task's own agent. */
export const codexCloudCli = agentCliTool({
  name: CODEX_CLOUD_AGENT_NAME,
  description:
    "Start an OpenAI Codex agent in Codex Cloud, to perform code analysis, generation, or research without using the user's computer. " +
    "It works from this project's GitHub repository, or in an environment the user saved in Codex Cloud. It does not see changes that are not on GitHub, and with neither a GitHub remote nor an environment it gets no files, so put what it needs in the prompt. " +
    'What it edits stays in Codex Cloud: only its answer comes back, so ask for the result or patch you need in the answer. ' +
    'It uses the ChatGPT sign-in of the Codex CLI (`codex login`); an API key does not work.',
  schema: CodexCloudInputSchema,
  // It runs on another computer.
  cwd: 'unknown',
  label: 'Codex Cloud',
  threadLabel: 'Codex Cloud thread',
  idField: 'thread_id',
  store: CodexCloudThreads,
  resumeId: (input: CodexCloudInput) => namedThread(input.thread_id),
  input: ({ prompt, model, thread }) => ({
    prompt,
    model:
      thread !== undefined || model === CODEX_CLOUD_DEFAULT_MODEL
        ? null
        : model,
    thread_id: thread,
  }),
  prepare: prepareLaunch,
});

/** The icon of the tool's own call. The steps of its turns are Codex's, whose
 *  icons `CODEX_ICONS` names. */
export const CODEX_CLOUD_ICONS: Readonly<Record<string, string>> =
  Object.freeze({ [CODEX_CLOUD_AGENT_NAME]: 'cloud-arrow-up' });
