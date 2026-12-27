import { Effect } from 'effect';

import { modelRefOf } from '@texra-ai/llm';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';
import { setReasoningLevel } from '@texra-ai/worldline/host';
import { isHeld, isModelOptionAvailable } from '@texra-ai/worldline/schemas';
import { resolveKnownCliModelId } from '@cli/runtime/platform/cliConfig';
import { loadModelOptions } from '@texra/model/modelOptions';
import { cliAgent } from '@cli/runtime/models/launchDefaults';
import type { CliPickerModel } from '@cli/runtime/models/modelAccess';
import {
  isModelOptionData,
  type AgentModelOption,
} from '@texra/shared/pickerOptions';
import {
  matchesModelChoice,
  modelChoiceAt,
  type ReasoningPick,
} from '@texra/shared/model/modelPicker';
import {
  sessionMeta,
  setTransientNotice,
  setCliSessionModelOverride,
} from '@cli/chat/tui/state/cliState';
import {
  appendLocalNotice,
  appendLocalRequestRejection,
} from '@cli/chat/tui/state/transcript';
import { selectChatModel, type SlashCommandContext } from './slashContext';

/** The models this chat can choose: the coding agent's own, or the enabled
 *  ones and `current`, which a chat may run without its being enabled. */
const chatModelOptions = Effect.fn('chatModelOptions')(function* (
  config: ConfigProvider,
  current: string,
) {
  const agent = yield* cliAgent(sessionMeta.get().externalAgent);
  if (agent) {
    const models: readonly AgentModelOption[] = yield* agent.listModels;
    return models;
  }
  const enabled = yield* loadModelOptions(config);
  if (!current || enabled.some((row) => matchesModelChoice(row, current)))
    return enabled;
  return [
    ...(yield* loadModelOptions(config, [modelRefOf(current)])),
    ...enabled,
  ];
});

/** The model the next message runs on: that of the task it continues, or the
 *  chat's own for a new one. */
export function currentChatModel(
  session: SlashCommandContext['session'],
): string {
  return session.continuedRoot()?.model ?? sessionMeta.get().model;
}

/** The models the picker lists, each with why the task the next message
 *  continues would refuse it. */
export const chatPickerModels = Effect.fn('chatPickerModels')(function* (
  context: SlashCommandContext,
) {
  const rows = (yield* chatModelOptions(
    context.cliContext.config,
    currentChatModel(context.session),
  )).filter((row) => !isModelOptionData(row) || isModelOptionAvailable(row));
  const root = context.session.continuedRoot();
  const refused: Readonly<Record<string, string>> = root
    ? (yield* context.runSession.request({
        kind: 'run.modelCheck',
        runId: root.id,
        models: rows.map((row) => row.value),
      })).refused
    : {};
  return rows.map((row): CliPickerModel => ({
    row,
    disabledReason: refused[row.value],
  }));
});

export interface CliModelPick {
  readonly model: AgentModelOption;
  readonly effort: ReasoningPick | undefined;
}

/** Why `/model` only lists while a launch is on its way. */
export const MODEL_SWITCH_WHILE_STARTING =
  'This task is starting; switch its model in a moment.';

/** One write path for switching the chat's model or effort, pre-run or
 *  live, in the chat's one order. */
const commitChatModelChange = Effect.fn('commitChatModelChange')(function* (
  nextModel: string,
  context: SlashCommandContext,
  level?: ReasoningPick,
) {
  // An external agent keeps its own preferences.
  const agent = sessionMeta.get().externalAgent;
  const remember =
    agent || level === undefined || level === 'persistent'
      ? Effect.void
      : setReasoningLevel({
          modelName: modelRefOf(nextModel),
          level,
        });
  if (!context.session.canSelectModel()) {
    setTransientNotice(MODEL_SWITCH_WHILE_STARTING);
    return;
  }
  // The task the next message continues keeps its model on its own rows; a
  // fresh one takes the chat's.
  const root = context.session.continuedRoot();
  const held = root !== undefined && isHeld(root);
  const { model } =
    agent || held
      ? { model: nextModel }
      : yield* selectChatModel(context.cliContext.config, {
          model: nextModel,
          reason: 'explicit-override',
        });
  if (!root) {
    yield* remember;
    setCliSessionModelOverride(model);
    appendLocalNotice(`Model set to ${model}.`);
    return;
  }

  const switched = yield* context.runSession
    .request({ kind: 'run.model', runId: root.id, model })
    .pipe(
      Effect.match({
        onFailure: (error) => {
          appendLocalRequestRejection(error, root.id);
          return false;
        },
        onSuccess: () => true,
      }),
    );
  if (!switched) return;
  yield* remember;
  setCliSessionModelOverride(model);
  // A run no session holds runs on the switched model from its next resume,
  // whose bind may still refuse it.
  appendLocalNotice(
    agent || held
      ? `Model switched to ${model}; the next model call uses it.`
      : `Model set to ${model}; it applies when this conversation resumes.`,
  );
});

export const applyCliModelSelection = Effect.fn('applyCliModelSelection')(
  function* (model: string, context: SlashCommandContext) {
    // Typed text takes the spellings `--model` takes (`Opus 5.6`), before
    // the first run and after it; a name that is none of them goes on as
    // typed and is refused by name.
    const typed = model.trim();
    yield* context.inOrder(
      Effect.suspend(() =>
        commitChatModelChange(
          sessionMeta.get().externalAgent
            ? typed
            : (resolveKnownCliModelId(typed) ?? typed),
          context,
        ),
      ),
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
  yield* context.inOrder(commitChatModelChange(nextModel, context, level));
});
