import { Effect } from 'effect';

import { modelRefOf, type ReasoningEffort } from '@texra-ai/llm';
import {
  type ProcessServices,
  setReasoningLevel,
} from '@texra-ai/worldline/host';
import {
  getModelLabel,
  REASONING_LEVEL_LABELS,
} from '@texra-ai/worldline/schemas';
import { resolveKnownCliModelId } from '@cli/runtime/platform/cliConfig';
import { CliUsageError } from '@cli/runtime/platform/cliContext';
import { loadModelOptions } from '@texra/model/modelOptions';
import {
  modelChoiceAt,
  PERSISTENT_LABEL,
  type ReasoningPick,
} from '@texra/shared/model/modelPicker';
import {
  rootRunId,
  sessionMeta,
  setTransientNotice,
  setCliSessionModelOverride,
} from '@cli/chat/tui/state/cliState';
import { currentView, runViewOf } from '@cli/chat/tui/state/sessionView';
import {
  appendLocalNotice,
  appendLocalRequestRejection,
} from '@cli/chat/tui/state/transcript';
import { selectChatModel, type SlashCommandContext } from './slashContext';

/** The model currently in effect for this chat: the next launch's selection or the held root's model. */
export function currentChatModel(
  session: SlashCommandContext['session'],
): string {
  if (session.canStartRootRun()) return sessionMeta.get().model;
  const runId = rootRunId.get();
  const run = runViewOf(currentView(), runId);
  return run?.queuedModel ?? run?.model ?? sessionMeta.get().model;
}

/** Parse a typed effort token or display label (`xhigh`, `extra high`,
 *  `extra-high`), or `persistent`. */
function parseCliReasoningEffort(input: string): ReasoningPick | undefined {
  const normalized = input
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, '');
  if (!normalized) return undefined;
  if (normalized === 'persistent') return 'persistent';
  for (const [effort, label] of Object.entries(REASONING_LEVEL_LABELS) as [
    ReasoningEffort,
    string,
  ][]) {
    if (
      effort === normalized ||
      label.toLowerCase().replaceAll(/[\s_-]+/g, '') === normalized
    ) {
      return effort;
    }
  }
  return undefined;
}

export interface CliModelPick {
  readonly model: string;
  readonly effort?: ReasoningEffort;
}

interface ModelChangeMessages {
  readonly busy: string;
  readonly noActiveChat: string;
  readonly beforeStart: (model: string) => string;
  readonly queued: (model: string) => string;
  readonly switched: (model: string) => string;
}

const MODEL_SWITCH_MESSAGES: ModelChangeMessages = {
  busy: 'Finish the active response before switching models.',
  noActiveChat:
    'Model switching requires an active chat. Start a new one with `texra chat --model=<name>`.',
  beforeStart: (model) => `Model set to ${model}.`,
  queued: (model) =>
    `Model switch to ${model} queued; it applies when this conversation resumes.`,
  switched: (model) => `Model switched to ${model}. Future turns will use it.`,
};

/** One write path for switching the chat's model or effort, pre-run or live. */
const commitChatModelChange = Effect.fn('commitChatModelChange')(function* (
  nextModel: string,
  context: SlashCommandContext,
  options: {
    readonly messages: ModelChangeMessages;
    readonly afterAccepted?: () => Effect.Effect<void, Error, ProcessServices>;
  },
) {
  if (context.session.canStartRootRun()) {
    const selection = yield* selectChatModel(context.stores, {
      model: nextModel,
      reason: 'explicit-override',
    });
    if (options.afterAccepted) yield* options.afterAccepted();
    setCliSessionModelOverride(selection.model);
    appendLocalNotice(options.messages.beforeStart(selection.model));
    return;
  }

  if (!context.session.canSelectModel()) {
    setTransientNotice(options.messages.busy);
    return;
  }

  const runId = rootRunId.get();
  if (runId === undefined) {
    setTransientNotice(options.messages.noActiveChat);
    return;
  }

  const switched = yield* context.runSession
    .request({ kind: 'run.model', runId, model: nextModel })
    .pipe(
      Effect.match({
        onFailure: (error) => {
          appendLocalRequestRejection(error, runId);
          return false;
        },
        onSuccess: () => true,
      }),
    );
  if (!switched) return;
  if (options.afterAccepted) yield* options.afterAccepted();
  // A run no session holds takes the switch at its next resume, which may
  // still refuse it; its `run.config` then names the model it runs on.
  if (runViewOf(currentView(), runId)?.holder !== 'here') {
    appendLocalNotice(options.messages.queued(nextModel));
    return;
  }
  setCliSessionModelOverride(nextModel);
  appendLocalNotice(options.messages.switched(nextModel));
});

export const applyCliModelSelection = Effect.fn('applyCliModelSelection')(
  function* (model: string, context: SlashCommandContext) {
    // Typed text takes the spellings `--model` takes (`Opus 5.5`), before
    // the first run and after it; a name that is none of them goes on as
    // typed and is refused by name.
    const typed = model.trim();
    yield* commitChatModelChange(
      resolveKnownCliModelId(typed) ?? typed,
      context,
      {
        messages: MODEL_SWITCH_MESSAGES,
      },
    );
  },
);

/** Apply a selection from `/model`, persisting any inline effort adjustment. */
export const applyCliModelPick = Effect.fn('applyCliModelPick')(function* (
  pick: CliModelPick,
  context: SlashCommandContext,
) {
  const current = currentChatModel(context.session);
  const ref = modelRefOf(pick.model.trim());
  if (pick.effort === undefined) {
    yield* applyCliModelSelection(
      modelRefOf(current) === ref ? current : pick.model,
      context,
    );
    return;
  }
  const level = pick.effort;
  const nextModel = modelChoiceAt(ref, level, current);
  yield* commitChatModelChange(nextModel, context, {
    messages: MODEL_SWITCH_MESSAGES,
    afterAccepted: () =>
      setReasoningLevel(context.stores.globalState, { modelName: ref, level }),
  });
});

/** `/effort <level>` and `/effort` picker selection: validate against the active
 *  model's route, persist the per-model default, and apply to the chat/run. */
export const applyCliEffortSelection = Effect.fn('applyCliEffortSelection')(
  function* (rawEffort: string, context: SlashCommandContext) {
    const current = currentChatModel(context.session);
    const [option] = yield* loadModelOptions(context.stores, [current]);
    const ref = modelRefOf(current);
    const label = option?.label ?? getModelLabel(ref);
    const efforts = option?.efforts;
    if (efforts === undefined) {
      return yield* new CliUsageError({
        message: `${label} does not offer selectable reasoning effort levels.`,
      });
    }
    const level = parseCliReasoningEffort(rawEffort);
    const offered: readonly ReasoningPick[] = [
      ...efforts.levels,
      ...(efforts.persistent === true ? ['persistent' as const] : []),
    ];
    if (level === undefined || !offered.includes(level)) {
      return yield* new CliUsageError({
        message: `Unsupported reasoning effort "${rawEffort.trim()}" for ${label}. Supported levels: ${offered.join(', ')}.`,
      });
    }
    const levelLabel =
      level === 'persistent' ? PERSISTENT_LABEL : REASONING_LEVEL_LABELS[level];
    const nextModel = modelChoiceAt(ref, level, current);
    yield* commitChatModelChange(nextModel, context, {
      messages: {
        busy: 'Finish the active response before changing reasoning effort.',
        noActiveChat:
          'Changing reasoning effort requires an active chat. Start a new one with `texra chat --model=<name>@<effort>`.',
        beforeStart: () =>
          `Reasoning effort set to ${levelLabel} for ${label}.`,
        queued: () =>
          `Reasoning effort ${levelLabel} queued for ${label}; it applies when this conversation resumes.`,
        switched: () =>
          `Reasoning effort set to ${levelLabel} for ${label}. Future turns will use it.`,
      },
      // Persistent reasoning is this chat's choice, not a saved level.
      ...(level !== 'persistent' && {
        afterAccepted: () =>
          setReasoningLevel(context.stores.globalState, {
            modelName: ref,
            level,
          }),
      }),
    });
  },
);
