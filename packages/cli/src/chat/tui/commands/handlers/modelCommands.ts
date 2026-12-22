import { Effect } from 'effect';

import { modelRefOf } from '@texra-ai/llm';
import type { SettingsStores } from '@texra-ai/worldline/plugins';
import { setReasoningLevel } from '@texra-ai/worldline/host';
import { runViewOf, isHeld } from '@texra-ai/worldline/schemas';
import { resolveKnownCliModelId } from '@cli/runtime/platform/cliConfig';
import { loadModelOptions } from '@texra/model/modelOptions';
import { cliAgent } from '@cli/runtime/models/launchDefaults';
import type { AgentModelOption } from '@texra/shared/pickerOptions';
import {
  matchesModelChoice,
  modelChoiceAt,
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

/** The models this chat can choose: the coding agent's own, or the enabled
 *  ones and `current`, which a chat may run without its being enabled. */
export const chatModelOptions = Effect.fn('chatModelOptions')(function* (
  stores: SettingsStores,
  current: string,
) {
  const agent = yield* cliAgent(sessionMeta.get().externalAgent);
  if (agent) {
    const models: readonly AgentModelOption[] = yield* agent.listModels;
    return models;
  }
  const enabled = yield* loadModelOptions(stores);
  if (!current || enabled.some((row) => matchesModelChoice(row, current)))
    return enabled;
  return [
    ...(yield* loadModelOptions(stores, [modelRefOf(current)])),
    ...enabled,
  ];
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

export interface CliModelPick {
  readonly model: AgentModelOption;
  readonly effort?: ReasoningPick;
}

/** One write path for switching the chat's model or effort, pre-run or live. */
const commitChatModelChange = Effect.fn('commitChatModelChange')(function* (
  nextModel: string,
  context: SlashCommandContext,
  level?: ReasoningPick,
) {
  // An external agent keeps its own preferences. Its thread lives
  // between turns even when the session currently holds no run.
  const agent = sessionMeta.get().externalAgent;
  const runId = rootRunId.get();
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
    appendLocalNotice(`Model set to ${selection.model}.`);
    return;
  }

  if (!context.session.canSelectModel()) {
    setTransientNotice('Finish the active response before switching models.');
    return;
  }

  if (runId === undefined) {
    setTransientNotice(
      'Model switching requires an active chat. Start a new one with `texra chat --model=<name>`.',
    );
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
  const run = runViewOf(listing.get(), runId);
  if (!agent && !(run && isHeld(run))) {
    appendLocalNotice(
      `Model set to ${nextModel}; it applies when this conversation resumes.`,
    );
    return;
  }
  setCliSessionModelOverride(nextModel);
  appendLocalNotice(
    `Model switched to ${nextModel}. Future turns will use it.`,
  );
});

export const applyCliModelSelection = Effect.fn('applyCliModelSelection')(
  function* (model: string, context: SlashCommandContext) {
    // Typed text takes the spellings `--model` takes (`Opus 5.6`), before
    // the first run and after it; a name that is none of them goes on as
    // typed and is refused by name.
    const typed = model.trim();
    yield* commitChatModelChange(
      sessionMeta.get().externalAgent
        ? typed
        : (resolveKnownCliModelId(typed) ?? typed),
      context,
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
  yield* commitChatModelChange(nextModel, context, level);
});
