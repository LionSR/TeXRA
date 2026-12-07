/**
 * The installed plugins' Claude Code hooks at the run loop's points. A point
 * is one site a set of hooks answers: a run's opening, a user follow-up, a
 * tool call, a turn's end. A step pins its hooks as one value
 * ({@link StepHooks}) and the loop runs each point through the value of the
 * step it runs under, so a plugin enabled or disabled mid-run reaches the
 * next step. Each invocation is recorded as a `hook.outcome` row, which the
 * caller commits through the run's one writer in the batch that the point
 * belongs to; a point the run already recorded is never run again, and its
 * recorded effect is used instead.
 */
import { callKey } from '@shared/session/runFacts';
import { ancestorIds } from '@agent/runtime/runRelation';
import * as path from 'node:path';

import {
  Clock,
  Effect,
  FileSystem,
  Order,
  Result,
  Schema,
  ScopedRef,
} from 'effect';

import type { FollowUpBatch } from '@agent/followUp/FollowUpReader';
import { getDisplayedInstruction } from '@agent/runtime/sessionDescription';
import { matchesHook, type ConfiguredHook } from '@common/plugins/hookConfig';
import { claudeToolCall } from '@tools/claudeTools';
import { interpretHookRun, type HookInput } from '@common/plugins/hookProtocol';
import { pluginDataDir, runHook } from '@common/plugins/pluginHooks';
import type { LoadablePlugin } from '@common/plugins/pluginTrust';
import { SessionRoots } from '@platform/rootedFs';
import {
  runsScript,
  type HookEvent,
  type HookOutcomePayload,
  type FinishedToolResult,
  type ToolDefinition,
} from '@shared/schemas';
import type { RunHistoryDraft, RunState } from '@shared/session/runState';

import { type RunCell, SessionLog } from '@shared/session/runHistory';
import { appendHead } from '@utils/text/appendTail';
import { formatResultCount } from '@utils/text/stringUtils';
import { workAutoApproved } from '../requests';
import type { SessionServices } from '../rootLaunch';
import type { AgentRunShape } from '../run/AgentRun';
import type { InputPart } from '@texra-ai/llm';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/** One installed plugin's command hook, as a step pinned it. */
interface StepHook {
  /** The plugin's id, `plugin:<name>`. */
  readonly plugin: string;
  readonly name: string;
  /** The plugin directory. */
  readonly root: string;
  /** The plugin's trust digest: a changed script is a different hook. */
  readonly revision: string;
  readonly hook: ConfiguredHook;
}

/** A hook's identity, as `tools.offered` records the step's set:
 *  `<plugin>@<revision>#<hook id>`. The plugin id and the trust digest hold
 *  no `@` or `#`; the hook id (`<source>/<event>/<group>/<index>`, its
 *  source a path the plugin chose) may hold either. */
const identityOf = (step: StepHook) =>
  `${step.plugin}@${step.revision}#${step.hook.id}`;

/** The plugin, hook id and event a recorded identity names. */
const readIdentity = (identity: string) => {
  const cut = identity.indexOf('#');
  const head = identity.slice(0, cut);
  const hook = identity.slice(cut + 1);
  return {
    plugin: head.slice(0, head.lastIndexOf('@')),
    hook,
    event: hook.split('/').at(-3),
  };
};

/** What the hooks of one point said, and the rows that record it. */
interface HookPoint {
  readonly rows: readonly RunHistoryDraft[];
  readonly outcomes: readonly HookOutcomePayload[];
  /** The context the model reads beside the prompt or the result, each
   *  labelled with its event and plugin; null when none. */
  readonly context: string | null;
}

/** A prompt point's rows, and the text parts its context adds to the
 *  prompt's message. */
interface PromptPoint {
  readonly rows: readonly RunHistoryDraft[];
  readonly parts: InputPart[];
}

type Services = ChildProcessSpawner | FileSystem.FileSystem | SessionServices;

/** Why a call is denied when a `PreToolUse` hook it was offered under is
 *  gone or changed: the hook is not run in its place. */
const GONE_MESSAGE = 'the hook this call was offered under is gone or changed';

/** The recorded outcome of a gone `PreToolUse` hook (`identity`) at
 *  `point`: never run, it denies the call. */
const goneDenial = (point: string, identity: string): HookOutcomePayload => {
  const { plugin, hook } = readIdentity(identity);
  return {
    point,
    event: 'PreToolUse',
    plugin,
    hook,
    durationMs: 0,
    status: 'unstartable',
    exitCode: null,
    decision: 'deny',
    reason: `${GONE_MESSAGE}: the call is not run`,
    updatedInput: null,
    context: null,
    ignored: [],
    stderr: GONE_MESSAGE,
  };
};

const pointOf = (
  outcomes: readonly HookOutcomePayload[],
  rows: readonly RunHistoryDraft[] = [],
): HookPoint => {
  const contexts = outcomes.flatMap(({ event, plugin, context }) =>
    context === null ? [] : [`[${event} hook of ${plugin}]\n${context}`],
  );
  return {
    rows,
    outcomes,
    context: contexts.length === 0 ? null : contexts.join('\n\n'),
  };
};

const partsOf = (context: string | null): InputPart[] =>
  context === null ? [] : [{ kind: 'text', text: context }];

/**
 * Run the hooks of `event` that `names` matches (a tool's names, a
 * session source, an agent type; every hook of an event without matcher
 * support when absent) at `point`, concurrently, or reuse the outcomes the
 * run recorded there; their stdin is `input` over the run's common fields.
 * `gone` names the `PreToolUse` hooks the call was offered under that are gone or changed: each denies it, never run.
 * Warnings and hook messages reach the run's log. Never fails: a hook that
 * cannot run is a recorded outcome with no effect.
 */
const hooksAt = Effect.fn('Hooks.at')(function* (
  run: AgentRunShape,
  state: RunState,
  hooks: readonly StepHook[],
  point: string,
  event: HookEvent,
  input: (base: InputBase) => HookInput,
  names?: readonly string[],
  gone: readonly string[] = [],
): Effect.fn.Return<HookPoint, never, Services> {
  const recorded = state.hookOutcomes[point];
  if (recorded !== undefined) return pointOf(recorded);
  const denied = gone.map((identity) => goneDenial(point, identity));
  const matched = hooks.filter(
    ({ hook }) =>
      hook.event === event &&
      (names === undefined || matchesHook(hook.matcher, names)),
  );
  const { workspace, globalStorage } = yield* SessionRoots;
  if (matched.length > 0 && workspace === undefined)
    run.logger.warn(
      `Not running ${formatResultCount(matched.length, `${event} hook`)}: this run has no workspace to run them in.`,
    );
  const runAll = (asked: HookInput) => {
    const stdin = JSON.stringify(asked);
    return Effect.forEach(
      matched,
      Effect.fnUntraced(function* (step) {
        const { run: ended, durationMs } = yield* runHook(step.hook, stdin, {
          pluginRoot: step.root,
          projectDir: workspace ?? '',
          pluginData: pluginDataDir(globalStorage, step.name),
        });
        const { status, warning, systemMessage, ...said } = interpretHookRun(
          asked,
          ended,
        );
        if (warning !== null)
          run.logger.warn(`${warning} (plugin ${step.name})`);
        if (systemMessage !== null)
          run.logger.info(`${event} hook of ${step.name}: ${systemMessage}`);
        // A failure keeps the start of stderr, or why the process never ran.
        const stderr =
          status === 'ok' || ended.kind === 'timeout'
            ? ''
            : appendHead(
                '',
                ended.kind === 'unstartable' ? ended.message : ended.stderr,
                2_000,
              );
        return {
          point,
          event,
          plugin: step.plugin,
          hook: step.hook.id,
          durationMs,
          status,
          exitCode: ended.kind === 'exited' ? ended.exitCode : null,
          ...said,
          stderr: stderr === '' ? null : stderr,
        } satisfies HookOutcomePayload;
      }),
      { concurrency: 'unbounded' },
    );
  };
  // The input is built only for hooks that run: it reads the run's parents.
  const ran =
    workspace === undefined || matched.length === 0
      ? []
      : yield* runAll(input(yield* inputBase(run)));
  const outcomes = [...ran, ...denied];
  return pointOf(
    outcomes,
    outcomes.map((payload): RunHistoryDraft => ({
      type: 'hook.outcome',
      aggregateId: run.runId,
      payload,
    })),
  );
});

/** The directory `run`'s hooks and their file paths are relative to. */
const cwdOf = (run: AgentRunShape) =>
  Effect.map(
    SessionRoots,
    ({ workspace }) => run.workingDirectory ?? workspace ?? '',
  );

/** The fields every event's input carries for `run`: its root run's id as
 *  the session (the top of its parent's attached ancestry, read from the
 *  store), its permission mode as
 *  its approvals decide, and for a child its own id and agent, as the
 *  reference gives a subagent's hooks. */
const inputBase = Effect.fn('inputBase')(function* (run: AgentRunShape) {
  const { parent } = run.entry;
  const log = yield* SessionLog;
  // The top of the line its rows record: a removed run at the top still
  // names the session.
  const above =
    parent === null
      ? []
      : yield* ancestorIds(
          (id) =>
            Effect.orDie(
              Effect.map(
                log.facts(id),
                (facts) => facts?.start?.parent?.id ?? null,
              ),
            ),
          parent,
        );
  const root = above.at(-1) ?? parent ?? run.runId;
  return {
    session_id: root,
    cwd: yield* cwdOf(run),
    permission_mode: (yield* workAutoApproved(run.runId))
      ? ('bypassPermissions' as const)
      : ('default' as const),
    ...(parent === null
      ? {}
      : { agent_id: run.runId, agent_type: run.config.label }),
  };
});
type InputBase = Effect.Success<ReturnType<typeof inputBase>>;

/**
 * `run`'s hooks for one step: the command hooks of the installed plugins it
 * accepted, by plugin id. A step that dispatches a resumed response is held
 * to the hooks the offering step recorded (`held`): it runs the recorded
 * hooks still installed as they were, none added since, and each recorded
 * `PreToolUse` hook that is gone or changed denies the calls instead of
 * running; the run's log names every one gone.
 */
export function stepHooks(
  run: AgentRunShape,
  installed: ReadonlyMap<string, LoadablePlugin>,
  held: readonly string[] | null,
) {
  const current = [...installed]
    .toSorted(([a], [b]) => Order.String(a, b))
    .flatMap(([plugin, { record, plugin: resolved, trust }]) =>
      resolved.hooks.hooks.map((hook): StepHook => ({
        plugin,
        name: record.name,
        root: record.path,
        revision: trust.digest,
        hook,
      })),
    );
  const recorded = held === null ? null : new Set(held);
  const hooks =
    recorded === null
      ? current
      : current.filter((step) => recorded.has(identityOf(step)));
  const present = new Set(hooks.map(identityOf));
  const gone = (held ?? []).filter((identity) => !present.has(identity));
  for (const identity of gone)
    run.logger.warn(
      `Hook ${identity} was pinned when this call was offered and is gone or changed now: a PreToolUse hook denies the call instead of running.`,
    );
  const goneBefore = gone.filter(
    (identity) => readIdentity(identity).event === 'PreToolUse',
  );
  const at = (
    state: RunState,
    point: string,
    event: HookEvent,
    input: (base: InputBase) => HookInput,
    names?: readonly string[],
  ) => hooksAt(run, state, hooks, point, event, input, names);
  const prompt = Effect.fn('Hooks.prompt')(function* (
    state: RunState,
    key: string,
    text: string,
  ): Effect.fn.Return<PromptPoint, never, Services> {
    if (run.entry.parent !== null) return { rows: [], parts: [] };
    const submit = yield* at(
      state,
      `UserPromptSubmit:${key}`,
      'UserPromptSubmit',
      (base) => ({
        ...base,
        hook_event_name: 'UserPromptSubmit',
        prompt: text,
      }),
    );
    return { rows: submit.rows, parts: partsOf(submit.context) };
  });
  return {
    /** What the step's `tools.offered` row records. */
    identities: held ?? current.map(identityOf),
    /** A root run's user prompt (`key`: `open`, or the follow-up that
     *  carries it): `UserPromptSubmit`, whose context joins its message. */
    prompt,
    /**
     * A root run's opening: `SessionStart` (`source: "startup"`), then the
     * opening prompt's `UserPromptSubmit`. Their rows commit in the opening
     * batch, and their context joins the first user message.
     */
    opening: Effect.fn('Hooks.opening')(function* (
      state: RunState,
      text: string,
    ): Effect.fn.Return<PromptPoint, never, Services> {
      if (run.entry.parent !== null) return { rows: [], parts: [] };
      const model = (yield* ScopedRef.get(run.model)).modelId;
      const start = yield* at(
        state,
        'SessionStart',
        'SessionStart',
        (base) => ({
          ...base,
          hook_event_name: 'SessionStart',
          source: 'startup',
          model,
        }),
        ['startup'],
      );
      // The prompt is what the user asked; the launch's request text wraps it.
      // `getDisplayedInstruction` is the one owner of that choice (the display
      // override when it carries content, else the instruction, both trimmed),
      // so the SessionStart prompt cannot diverge from the stream tab and
      // session description over a blank or padded override.
      const asked = getDisplayedInstruction(run.config) || text;
      const submit = yield* prompt(state, 'open', asked);
      return {
        rows: [...start.rows, ...submit.rows],
        parts: [...partsOf(start.context), ...submit.parts],
      };
    }),
    /**
     * A completed turn's `Stop` (a root) or `SubagentStop` (a child), if
     * any: its rows, which commit before `waiting`, and the turn a block
     * opens with its reason, even in a one-shot run. `stop_hook_active`
     * (after a block's turn, or in a script's run) is not blocked, which
     * bounds the loop.
     */
    stop: Effect.fn('Hooks.stop')(function* (
      turn: { readonly state: RunState; readonly outcome: string },
      lastMessage: string,
    ) {
      if (turn.outcome !== 'completed') return { rows: [], block: null };
      const { state } = turn;
      const blocked = state.hookOutcomes[`Stop:${state.turn - 1}`] ?? [];
      const common = {
        stop_hook_active:
          runsScript(run.config) || blocked.some((o) => o.context !== null),
        last_assistant_message: lastMessage,
      } as const;
      const root = run.entry.parent === null;
      const { rows, context: text } = yield* at(
        state,
        `Stop:${state.turn}`,
        root ? 'Stop' : 'SubagentStop',
        (base) =>
          root
            ? { ...base, ...common, hook_event_name: 'Stop' }
            : {
                ...base,
                ...common,
                hook_event_name: 'SubagentStop',
                agent_id: run.runId,
                agent_type: run.config.label,
              },
        root ? undefined : [run.config.label],
      );
      const block: FollowUpBatch | null =
        text === null ? null : { kind: 'synthetic', text };
      return { rows, block };
    }),
    /**
     * One tool call's `PreToolUse`, matched on the call's Claude Code name
     * and its own (or as the run recorded them), its input decoded by
     * `schema` (the tool's): their `outcomes`, which the chain
     * (`toolGuard.ts`) decides on, and `fromHook`, which reads a rewrite as
     * the harness tool's input. `after` runs the call's `PostToolUse` once
     * it executed, timed from `bodyStarts`, on its result as the run history
     * stores it, and returns the rows that commit with that result (none
     * for a result that is not `executed`).
     */
    preToolUse: Effect.fn('Hooks.preToolUse')(function* (
      cell: Pick<RunCell, 'current'>,
      call: { readonly callId: string; readonly toolName: string },
      responseId: string,
      toolInput: unknown,
      schema: ToolDefinition['schema'],
    ) {
      // Hooks see the decoded input, so a rewrite keeps the fields they never saw.
      const read = schema && Schema.decodeUnknownResult(schema)(toolInput);
      const issued = read && Result.isSuccess(read) ? read.success : toolInput;
      const cwd = yield* cwdOf(run);
      const claude = claudeToolCall(call.toolName, issued, (file) =>
        typeof file === 'string' ? path.resolve(cwd, file.trim()) : file,
      );
      const names = [claude.toolName, call.toolName];
      const tool = {
        tool_name: claude.toolName,
        tool_input: claude.toolInput,
        tool_use_id: call.callId,
      };
      const point = callKey(responseId, call.callId);
      const pre = yield* hooksAt(
        run,
        yield* cell.current,
        hooks,
        `PreToolUse:${point}`,
        'PreToolUse',
        (base) => ({ ...base, ...tool, hook_event_name: 'PreToolUse' }),
        names,
        goneBefore,
      );
      // `duration_ms` runs from the body's start (after approval and
      // PreToolUse) to its result's PostToolUse, on the monotonic clock,
      // which a step of the wall clock cannot make negative.
      let startedAt: bigint | undefined;
      const bodyStarts = Effect.map(Clock.monotonicTimeNanos, (now) => {
        startedAt = now;
      });
      const after = Effect.fn('Hooks.postToolUse')(function* (
        result: FinishedToolResult,
      ) {
        if (result.status !== 'executed') return [];
        const timed =
          startedAt === undefined
            ? {}
            : {
                duration_ms: Number(
                  ((yield* Clock.monotonicTimeNanos) - startedAt) / 1_000_000n,
                ),
              };
        const post = yield* at(
          yield* cell.current,
          `PostToolUse:${point}`,
          'PostToolUse',
          (base) => ({
            ...base,
            ...tool,
            tool_input:
              pre.outcomes.find((o) => o.updatedInput !== null)?.updatedInput ??
              claude.toolInput,
            hook_event_name: 'PostToolUse',
            tool_response: result,
            ...timed,
          }),
          names,
        );
        return post.rows;
      });
      return { ...pre, fromHook: claude.fromHook, bodyStarts, after };
    }),
    /** The text part a call's recorded hooks add after its result. */
    callText: (state: RunState, responseId: string, callId: string) => {
      const point = callKey(responseId, callId);
      return partsOf(
        pointOf([
          ...(state.hookOutcomes[`PreToolUse:${point}`] ?? []),
          ...(state.hookOutcomes[`PostToolUse:${point}`] ?? []),
        ]).context,
      );
    },
  };
}

/** What a step's hooks run at each of the loop's points. */
export type StepHooks = ReturnType<typeof stepHooks>;

/** What one call's `PreToolUse` hooks recorded, and what its body's start
 *  and its result then run of them. */
export type ToolCallHooks = Effect.Success<ReturnType<StepHooks['preToolUse']>>;

/** The hooks of `run`'s current step; none before its first step opens. */
export const hooksOf = (run: AgentRunShape) =>
  Effect.map(
    ScopedRef.get(run.steps),
    (open) => open?.tools.hooks ?? stepHooks(run, new Map(), null),
  );
