import { Effect } from 'effect';

import { modelRefOf, selectModel } from '@texra-ai/llm';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import { setReasoningLevel } from '@texra-ai/worldline/host';
import { runViewOf, getModelLabel } from '@texra-ai/worldline/schemas';
import { resolveKnownCliModelId } from '@cli/runtime/platform/cliConfig';
import { CliUsageError } from '@cli/runtime/platform/cliContext';
import { loadModelOptions } from '@texra/model/modelOptions';
import { cliAgent } from '@cli/runtime/models/launchDefaults';
import type {
  AgentModelOption,
  ModelOptionData,
} from '@texra/shared/pickerOptions';
import {
  matchesModelChoice,
  modelChoiceAt,
  REASONING_PICK_LABELS,
  reasoningPicks,
  type ReasoningPick,
} from '@texra/shared/model/modelPicker';
import {
  rootRunId,
  sessionMeta,
  setTransientNotice,
  setCliSessionModelOverride,
} from '@cli/chat/tui/state/cliState';
import { listing } from '@cli/chat/tui/state/sessionView';
import {
  appendLocalNotice,
  appendLocalRequestRejection,
} from '@cli/chat/tui/state/transcript';
import { selectChatModel, type SlashCommandContext } from './slashContext';

/** The current agent owns its models and effort levels. An effort
 * picker needs the route's defaults before the current override. */
export const chatModelOptions = Effect.fn('chatModelOptions')(function* (
  stores: SettingsStores,
  current?: string,
) {
  const agent = yield* cliAgent(sessionMeta.get().externalAgent);
  if (agent) {
    const models: readonly (AgentModelOption | ModelOptionData)[] =
      yield* agent.listModels;
    return current === undefined
      ? models
      : models.filter((row) => matchesModelChoice(row, current));
  }
  if (current === undefined) return yield* loadModelOptions(stores);
  const selection = selectModel(current);
  const route = selection
    ? selection.config.ref +
      (selection.request.mode ? `+${selection.request.mode}` : '')
    : current;
  return yield* loadModelOptions(stores, [route]);
});

/** The model currently in effect for this chat: the next launch's selection or the held root's model. */
export function currentChatModel(
  session: SlashCommandContext['session'],
): string {
  if (session.canStartRootRun()) return sessionMeta.get().model;
  const runId = rootRunId.get();
  const run = runViewOf(listing.get(), runId);
  return run?.model ?? sessionMeta.get().model;
}

/** Parse a typed effort token or display label (`xhigh`, `extra high`,
 *  `extra-high`), or `persistent`. */
function parseCliReasoningEffort(input: string): ReasoningPick | undefined {
  const normalized = input
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/g, '');
  if (!normalized) return undefined;
  for (const [effort, label] of Object.entries(REASONING_PICK_LABELS) as [
    ReasoningPick,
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
  readonly model: AgentModelOption;
  readonly effort?: ReasoningPick;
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
    `Model set to ${model}; it applies when this conversation resumes.`,
  switched: (model) => `Model switched to ${model}. Future turns will use it.`,
};

/** One write path for switching the chat's model or effort, pre-run or live. */
const commitChatModelChange = Effect.fn('commitChatModelChange')(function* (
  nextModel: string,
  context: SlashCommandContext,
  options: {
    readonly messages: ModelChangeMessages;
    readonly pick?: ReasoningPick;
  },
) {
  // An external agent keeps its own preferences. Its thread lives
  // between turns even when the session currently holds no run.
  const agent = sessionMeta.get().externalAgent;
  const runId = rootRunId.get();
  const level = options.pick;
  const remember =
    agent || level === undefined || level === 'persistent'
      ? Effect.void
      : setReasoningLevel(context.stores.globalState, {
          modelName: modelRefOf(nextModel),
          level,
        });
  if (context.session.canStartRootRun() && !(agent && runId)) {
    const selection = agent
      ? { model: nextModel }
      : yield* selectChatModel(context.stores, {
          model: nextModel,
          reason: 'explicit-override',
        });
    yield* remember;
    setCliSessionModelOverride(selection.model);
    appendLocalNotice(options.messages.beforeStart(selection.model));
    return;
  }

  if (!context.session.canSelectModel()) {
    setTransientNotice(options.messages.busy);
    return;
  }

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
  yield* remember;
  // A run no session holds runs on the switched model from its next resume,
  // whose bind may still refuse it.
  if (!agent && runViewOf(listing.get(), runId)?.holder !== 'here') {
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
      sessionMeta.get().externalAgent
        ? typed
        : (resolveKnownCliModelId(typed) ?? typed),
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
  if (pick.effort === undefined) {
    yield* applyCliModelSelection(
      matchesModelChoice(pick.model, current) ? current : pick.model.value,
      context,
    );
    return;
  }
  const level = pick.effort;
  const nextModel = modelChoiceAt(pick.model, level, current);
  yield* commitChatModelChange(nextModel, context, {
    messages: MODEL_SWITCH_MESSAGES,
    pick: level,
  });
});

/** `/effort <level>` and `/effort` picker selection: validate against the active
 *  model's route, persist the per-model default, and apply to the chat/run. */
export const applyCliEffortSelection = Effect.fn('applyCliEffortSelection')(
  function* (rawEffort: string, context: SlashCommandContext) {
    const current = currentChatModel(context.session);
    const [option] = yield* chatModelOptions(context.stores, current);
    const ref = modelRefOf(current);
    const label = option?.label ?? getModelLabel(ref);
    const efforts = option?.efforts;
    if (!option || efforts === undefined) {
      return yield* new CliUsageError({
        message: `${label} does not offer selectable reasoning effort levels.`,
      });
    }
    const level = parseCliReasoningEffort(rawEffort);
    const offered = reasoningPicks(efforts);
    if (level === undefined || !offered.includes(level)) {
      return yield* new CliUsageError({
        message: `Unsupported reasoning effort "${rawEffort.trim()}" for ${label}. Supported levels: ${offered.join(', ')}.`,
      });
    }
    const levelLabel = REASONING_PICK_LABELS[level];
    const nextModel = modelChoiceAt(option, level, current);
    yield* commitChatModelChange(nextModel, context, {
      messages: {
        busy: 'Finish the active response before changing reasoning effort.',
        noActiveChat:
          'Changing reasoning effort requires an active chat. Start a new one with `texra chat --model=<name>@<effort>`.',
        beforeStart: () =>
          `Reasoning effort set to ${levelLabel} for ${label}.`,
        queued: () =>
          `Reasoning effort set to ${levelLabel} for ${label}; it applies when this conversation resumes.`,
        switched: () =>
          `Reasoning effort set to ${levelLabel} for ${label}. Future turns will use it.`,
      },
      pick: level,
    });
  },
);
