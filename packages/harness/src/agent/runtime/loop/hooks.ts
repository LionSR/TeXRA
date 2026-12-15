/**
 * The installed plugins' Claude Code hooks at the run loop's points. A point
 * is one site a set of hooks answers: a run's opening, a user follow-up, a
 * tool call, a turn's end. A step takes its hooks as one value
 * ({@link StepHooks}) and the loop runs each point through the value of the
 * step it runs under, so a plugin enabled or disabled mid-run reaches the
 * next step. A hook runs when its point is reached, and what it said is
 * kept in memory, as Codex and opencode keep it: nothing of it is written,
 * so after a restart a point whose effect had not committed runs its hooks
 * again.
 */
import { ancestorIds } from '@agent/runtime/runRelation';
import * as path from 'node:path';

import { Clock, Effect, FileSystem, Order, ScopedRef } from 'effect';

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
  type HookOutcome,
  type FinishedToolResult,
} from '@shared/schemas';

import { SessionLog } from '@shared/session/runHistory';
import { formatResultCount } from '@utils/text/stringUtils';
import { workAutoApproved } from '../requests';
import type { SessionServices } from '../rootLaunch';
import type { AgentRunShape } from '../run/AgentRun';
import type { InputPart } from '@texra-ai/llm';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/** The key of a call among a run's calls: its id within the response that
 *  issued it, as a provider reuses call ids across responses. */
const callKey = (responseId: string, callId: string): string =>
  `${responseId}/${callId}`;

/** One installed plugin's command hook, as a step took it. */
interface StepHook {
  /** The plugin's id, `plugin:<name>`. */
  readonly plugin: string;
  readonly name: string;
  /** The plugin directory. */
  readonly root: string;
  readonly hook: ConfiguredHook;
}

/** What the hooks of one point said. */
interface HookPoint {
  readonly outcomes: readonly HookOutcome[];
  /** The context the model reads beside the prompt or the result, each
   *  labelled with its event and plugin; null when none. */
  readonly context: string | null;
}

type Services = ChildProcessSpawner | FileSystem.FileSystem | SessionServices;

const pointOf = (outcomes: readonly HookOutcome[]): HookPoint => {
  const contexts = outcomes.flatMap(({ event, plugin, context }) =>
    context === null ? [] : [`[${event} hook of ${plugin}]\n${context}`],
  );
  return {
    outcomes,
    context: contexts.length === 0 ? null : contexts.join('\n\n'),
  };
};

const partsOf = (context: string | null): InputPart[] =>
  context === null ? [] : [{ kind: 'text', text: context }];

/**
 * Run the hooks of `event` that `names` matches (a tool's names, a session
 * source, an agent type; every hook of an event without matcher support
 * when absent), concurrently; their stdin is `input` over the run's common
 * fields. Warnings and hook messages reach the run's log. Never fails: a
 * hook that cannot run has no effect, and its warning says why.
 */
const hooksAt = Effect.fn('Hooks.at')(function* (
  run: AgentRunShape,
  hooks: readonly StepHook[],
  event: HookEvent,
  input: (base: InputBase) => HookInput,
  names?: readonly string[],
): Effect.fn.Return<HookPoint, never, Services> {
  const matched = hooks.filter(
    ({ hook }) =>
      hook.event === event &&
      (names === undefined || matchesHook(hook.matcher, names)),
  );
  if (matched.length === 0) return pointOf([]);
  const { workspace, globalStorage } = yield* SessionRoots;
  if (workspace === undefined) {
    run.logger.warn(
      `Not running ${formatResultCount(matched.length, `${event} hook`)}: this run has no workspace to run them in.`,
    );
    return pointOf([]);
  }
  // The input is built only for hooks that run: it reads the run's parents.
  const asked = input(yield* inputBase(run));
  const stdin = JSON.stringify(asked);
  const outcomes = yield* Effect.forEach(
    matched,
    Effect.fnUntraced(function* (step) {
      const { run: ended } = yield* runHook(step.hook, stdin, {
        pluginRoot: step.root,
        projectDir: workspace,
        pluginData: pluginDataDir(globalStorage, step.name),
      });
      const { warning, systemMessage, ...said } = interpretHookRun(
        asked,
        ended,
      );
      if (warning !== null) run.logger.warn(`${warning} (plugin ${step.name})`);
      if (systemMessage !== null)
        run.logger.info(`${event} hook of ${step.name}: ${systemMessage}`);
      return { event, plugin: step.plugin, ...said } satisfies HookOutcome;
    }),
    { concurrency: 'unbounded' },
  );
  return pointOf(outcomes);
});

/** The directory `run`'s hooks and their file paths are relative to: the
 *  hook input's `cwd` is a string, empty when the run works in none. */
const cwdOf = (run: AgentRunShape) => run.cwd ?? '';

/** The fields every event's input carries for `run`: its root run's id as
 *  the session (the top of its parent's attached ancestry, read from the
 *  store), its permission mode as
 *  its approvals decide, and for a child its own id and agent, as the
 *  reference gives a subagent's hooks. */
const inputBase = Effect.fn('inputBase')(function* (run: AgentRunShape) {
  const parent = run.entry.start.parent?.id ?? null;
  const log = yield* SessionLog;
  // The top of the line its rows record: a removed run at the top still
  // names the session.
  const above = parent === null ? [] : yield* ancestorIds(log, parent);
  const root = above.at(-1) ?? parent ?? run.runId;
  return {
    session_id: root,
    cwd: cwdOf(run),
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
 * accepted, by plugin id, as they are installed now. What a call's hooks
 * said is kept for the call's delivery in this step (`callText`).
 */
export function stepHooks(
  run: AgentRunShape,
  installed: ReadonlyMap<string, LoadablePlugin>,
) {
  const hooks = [...installed]
    .toSorted(([a], [b]) => Order.String(a, b))
    .flatMap(([plugin, { record, plugin: resolved }]) =>
      resolved.hooks.hooks.map((hook): StepHook => ({
        plugin,
        name: record.name,
        root: record.path,
        hook,
      })),
    );
  // What each call's PreToolUse and PostToolUse hooks said, by call.
  const said = new Map<string, HookOutcome[]>();
  const at = (
    event: HookEvent,
    input: (base: InputBase) => HookInput,
    names?: readonly string[],
  ) => hooksAt(run, hooks, event, input, names);
  const prompt = Effect.fn('Hooks.prompt')(function* (text: string) {
    if (run.entry.start.parent !== null) return [];
    const submit = yield* at('UserPromptSubmit', (base) => ({
      ...base,
      hook_event_name: 'UserPromptSubmit',
      prompt: text,
    }));
    return partsOf(submit.context);
  });
  return {
    /** A root run's user prompt: `UserPromptSubmit`, whose context joins
     *  its message as the text parts this answers. */
    prompt,
    /**
     * A root run's opening: `SessionStart` (`source: "startup"`), then the
     * opening prompt's `UserPromptSubmit`. Their context joins the first
     * user message.
     */
    opening: Effect.fn('Hooks.opening')(function* (text: string) {
      if (run.entry.start.parent !== null) return [];
      const model = (yield* ScopedRef.get(run.model)).modelId;
      const start = yield* at(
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
      return [...partsOf(start.context), ...(yield* prompt(asked))];
    }),
    /**
     * A completed turn's `Stop` (a root) or `SubagentStop` (a child), if
     * any: the turn a block opens with its reason, even in a one-shot run.
     * `stop_hook_active` (`blockedBefore`: the turn before was a block's, in
     * this activation; or in a script's run) is not blocked, which bounds
     * the loop.
     */
    stop: Effect.fn('Hooks.stop')(function* (
      outcome: string,
      lastMessage: string,
      blockedBefore: boolean,
    ) {
      if (outcome !== 'completed') return null;
      const common = {
        stop_hook_active: runsScript(run.config) || blockedBefore,
        last_assistant_message: lastMessage,
      } as const;
      const root = run.entry.start.parent === null;
      const { context: text } = yield* at(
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
      return block;
    }),
    /**
     * One tool call's `PreToolUse`, matched on the call's Claude Code name
     * and its own, over `issued`, its input as its tool decoded it, or as
     * issued when it does not decode, so a rewrite keeps the fields the
     * hooks never saw: their `outcomes`, which the chain (`toolGuard.ts`)
     * decides on, and `fromHook`, which reads a rewrite as the harness
     * tool's input. `after` runs the call's `PostToolUse` once it executed,
     * timed from `bodyStarts`, on its result as the run history stores it
     * (none for a result that is not `executed`).
     */
    preToolUse: Effect.fn('Hooks.preToolUse')(function* (
      call: { readonly callId: string; readonly toolName: string },
      responseId: string,
      issued: unknown,
    ) {
      const cwd = cwdOf(run);
      const claude = claudeToolCall(call.toolName, issued, (file) =>
        typeof file === 'string' ? path.resolve(cwd, file.trim()) : file,
      );
      const names = [claude.toolName, call.toolName];
      const tool = {
        tool_name: claude.toolName,
        tool_input: claude.toolInput,
        tool_use_id: call.callId,
      };
      const key = callKey(responseId, call.callId);
      const pre = yield* at(
        'PreToolUse',
        (base) => ({ ...base, ...tool, hook_event_name: 'PreToolUse' }),
        names,
      );
      said.set(key, [...pre.outcomes]);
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
        if (result.status !== 'executed') return;
        const timed =
          startedAt === undefined
            ? {}
            : {
                duration_ms: Number(
                  ((yield* Clock.monotonicTimeNanos) - startedAt) / 1_000_000n,
                ),
              };
        const post = yield* at(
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
        said.set(key, [...pre.outcomes, ...post.outcomes]);
      });
      return { ...pre, fromHook: claude.fromHook, bodyStarts, after };
    }),
    /** The text part a call's hooks add after its result: what they said
     *  in this step, none for a call that finished before it. */
    callText: (responseId: string, callId: string) =>
      partsOf(pointOf(said.get(callKey(responseId, callId)) ?? []).context),
  };
}

/** What a step's hooks run at each of the loop's points. */
export type StepHooks = ReturnType<typeof stepHooks>;

/** What one call's `PreToolUse` hooks said, and what its body's start and
 *  its result then run of them. */
export type ToolCallHooks = Effect.Success<ReturnType<StepHooks['preToolUse']>>;

/** The hooks of `run`'s current step; none before its first step opens. */
export const hooksOf = (run: AgentRunShape) =>
  Effect.map(
    ScopedRef.get(run.steps),
    (open) => open?.tools.hooks ?? stepHooks(run, new Map()),
  );
