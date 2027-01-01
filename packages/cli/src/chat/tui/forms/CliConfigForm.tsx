// `/config` and `texra config` — view and edit host-neutral settings.
//
// A list and a drill-in: selecting a boolean toggles it inline, an enum opens a
// value picker, and a string or number opens a text editor.

import { Settings } from '@texra-ai/worldline/plugins';
import { type ConfigTarget, joinFacts } from '@texra-ai/worldline/schemas';
import { Effect, Result, Schema } from 'effect';
import { useInput } from 'ink';
import { useState } from 'react';

import { isCtrlInput } from '@cli/tui/inputKeys';
import { BACK_HINT } from '@cli/tui/ui/KeyHints';
import type { SelectItem } from '@cli/tui/ui/Select';
import { tuiNotices } from '@cli/chat/tui/hosts/tuiNotices';
import { CLI_PLAN_SWITCH_PLACE } from '@cli/chat/tui/commands/handlers/modelAccessCommands';
import {
  commitProviderKey,
  providerKeyRows,
} from '@texra/controllers/settingsView/providerKeyActions';
import { codingPlanSwitches } from '@texra/controllers/modelAccess/modelAccessPreference';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { applyStateSettingUpdate } from '@texra/controllers/settingsView/stateSettingWrite';
import type { StateSettingValue } from '@texra/shared/settingsView/settingsViewMessages';
import {
  settingEnumChoices,
  settingEnumOptions,
  settingTextValue,
  settingValueKind,
} from '@texra/shared/settingsView/settingRows';
import {
  CliConfigGroupSchema,
  type CliConfigGroup,
  type TexraSettingRow,
} from '@texra/shared/settings/settingSurfaces';

import { EnabledModelsForm, MODEL_LIST_LABEL } from './EnabledModelsForm';
import { ListForm } from './_shared/ListForm';
import { TextEntryForm } from './_shared/TextEntryForm';
import { runFormWrite, useAsyncResource } from './_shared/useAsyncListForm';
import {
  formatProviderApiKeySummary,
  ProviderApiKeyForm,
} from './ProviderApiKeyForm';
import { SkillsSettingsForm } from './SkillsSettingsForm';
import { useChatProcess } from '../chatProcess';

const RESET_HINTS = [{ key: 'Ctrl-R', action: 'reset' }];

type SettingEditKind =
  | 'skills'
  | 'boolean'
  | 'enum'
  | 'string'
  | 'number'
  | 'readonly';

/** How a setting is edited in `/config`, derived from its schema. */
function settingEditKind(entry: TexraSettingRow): SettingEditKind {
  if (entry.skillsForm) return 'skills';
  if (settingEnumOptions(entry)) return 'enum';
  return settingValueKind(entry) ?? 'readonly';
}

/** Whose file a setting is written to, as the list says it: the project's
 *  own, this user's for the project, or the user's for every project. */
const TARGET_LABEL: Readonly<Record<ConfigTarget, string>> = {
  workspace: 'project',
  local: 'local',
  global: 'global',
};

/** A setting's current value as the list shows it: an enum value by its
 *  choice label, the label every settings UI shows. */
function formatSettingValue(entry: TexraSettingRow, value: unknown): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (value === '' || value == null) return '(empty)';
  const choice = settingEnumChoices(entry)?.find((c) => c.value === value);
  return choice?.label ?? String(value);
}

function buildConfigListItems(
  entries: readonly TexraSettingRow[],
  readValue: (entry: TexraSettingRow) => unknown,
): Array<SelectItem<string>> {
  return entries.map((entry) => {
    const kind = settingEditKind(entry);
    const valueText =
      kind === 'skills' ? 'open' : formatSettingValue(entry, readValue(entry));
    return {
      value: entry.key,
      label: entry.title,
      description: joinFacts([
        valueText,
        TARGET_LABEL[entry.configTarget ?? 'workspace'],
        kind === 'readonly' && 'read-only',
      ]),
      disabled: kind === 'readonly',
    };
  });
}

/** The value of the action row that leads the category list. */
const API_KEYS_ROW = 'api-keys';
/** The value of the row that opens the model list. */
const MODEL_LIST_ROW = 'model-list';

/** Whether a picked value names a `/config` group, not a linked form. */
const isConfigGroup = Schema.is(CliConfigGroupSchema);

const CONFIG_CATEGORY_LABELS: Readonly<Record<CliConfigGroup, string>> = {
  git: 'Git',
  // What a task's agents may do, and the external coding agents' options.
  agents: 'Tasks and agents',
  model: 'Models and providers',
  tools: 'Tools',
};

type ConfigFormMode =
  | { readonly kind: 'categories' | 'api-keys' | 'model-list' | 'skills' }
  | {
      readonly kind: 'list';
      readonly category: CliConfigGroup;
      /** The setting open in the enum picker or the text editor. */
      readonly editing?: TexraSettingRow;
    };

export interface CliConfigFormProps {
  readonly availableRows: number;
  readonly onClose: () => void;
  readonly onError: (error: unknown) => void;
}

/** The form both `texra config` and `/config` mount. */
export function CliConfigForm(props: CliConfigFormProps): React.JSX.Element {
  const { chat, roots } = useChatProcess();
  const apiKeys = useAsyncResource({
    load: () => providerKeyRows(roots.config),
    onError: props.onError,
  });
  const planSwitches = useAsyncResource({
    load: () => codingPlanSwitches(roots.config),
    onError: props.onError,
  });
  const [mode, setMode] = useState<ConfigFormMode>({ kind: 'categories' });
  // What each setting shows while a write of it is on its way: a write is
  // async, so without this a rapid second toggle would recompute from a
  // store the first has not reached yet. Set synchronously (so the
  // next keypress sees it) and dropped when its own write ends, whichever
  // way, so the row reads the store again; a newer write's value stays.
  const [overrides, setOverrides] = useState<
    Record<string, { readonly value: unknown }>
  >({});

  const effective = (entry: TexraSettingRow): unknown => {
    const shown = overrides[entry.key];
    return shown === undefined
      ? (planSwitches.data?.[entry.key] ?? Settings.get(roots.config, entry))
      : shown.value;
  };

  // `null` deletes the key, so the setting's default reappears.
  const commit = (entry: TexraSettingRow, value: StateSettingValue): void => {
    const shown = {
      value: value ?? TEXRA_SETTINGS.catalog.defaultOf(entry.key),
    };
    setOverrides((current) => ({ ...current, [entry.key]: shown }));
    const ended = () =>
      setOverrides((current) => {
        if (current[entry.key] !== shown) return current;
        const { [entry.key]: _ended, ...rest } = current;
        return rest;
      });
    runFormWrite(
      chat,
      () =>
        Effect.andThen(
          applyStateSettingUpdate(entry, value, roots),
          planSwitches.refresh(),
        ),
      {
        onSuccess: ended,
        onError: (cause) => {
          ended();
          props.onError(cause);
        },
      },
    );
  };

  // Ctrl-R resets the setting open in the enum picker or the text editor.
  useInput((input, key) => {
    if (mode.kind !== 'list' || !mode.editing) return;
    if (isCtrlInput(input, key, 'r')) {
      commit(mode.editing, null);
      setMode({ kind: 'list', category: mode.category });
    }
  });

  const backToCategories = (): void => setMode({ kind: 'categories' });
  if (mode.kind === 'api-keys') {
    return (
      <ProviderApiKeyForm
        availableRows={props.availableRows}
        status={apiKeys}
        // The save and the refresh that follows it are one program.
        onSave={(provider, key) =>
          Effect.gen(function* () {
            yield* commitProviderKey(
              tuiNotices,
              provider,
              key,
              CLI_PLAN_SWITCH_PLACE,
            );
            apiKeys.setData((current) =>
              current?.map((row) =>
                row.provider === provider
                  ? { ...row, status: 'secret' as const }
                  : row,
              ),
            );
            yield* Effect.all([apiKeys.refresh(), planSwitches.refresh()], {
              concurrency: 'unbounded',
            });
          })
        }
        onDone={backToCategories}
        onCancel={backToCategories}
      />
    );
  }
  if (mode.kind === 'model-list') {
    return (
      <EnabledModelsForm
        availableRows={props.availableRows}
        onClose={backToCategories}
        onError={props.onError}
      />
    );
  }
  if (mode.kind === 'skills') {
    return (
      <SkillsSettingsForm
        availableRows={props.availableRows}
        onClose={backToCategories}
        onError={props.onError}
      />
    );
  }

  if (mode.kind !== 'list') {
    const categories = [
      {
        value: API_KEYS_ROW,
        label: 'API keys',
        description: formatProviderApiKeySummary(apiKeys),
      },
      {
        value: MODEL_LIST_ROW,
        label: MODEL_LIST_LABEL,
        description: 'Choose the models /model offers',
      },
      // One row per group some setting is listed under.
      ...Array.from(
        new Set(
          TEXRA_SETTINGS.cliRows.flatMap(
            ({ surfaces }) => surfaces.cliConfig ?? [],
          ),
        ),
        (group) => ({ value: group, label: CONFIG_CATEGORY_LABELS[group] }),
      ),
    ];
    return (
      <ListForm
        title="/config"
        availableRows={props.availableRows}
        items={categories}
        action="open"
        onSelect={(category) => {
          if (category === API_KEYS_ROW || category === MODEL_LIST_ROW)
            setMode({ kind: category });
          else if (isConfigGroup(category)) setMode({ kind: 'list', category });
        }}
        onCancel={props.onClose}
      />
    );
  }

  const { category, editing } = mode;
  const backToList = (): void => setMode({ kind: 'list', category });
  if (editing && settingEditKind(editing) === 'enum') {
    const entry = editing;
    const current = effective(entry);
    return (
      <ListForm
        title={joinFacts(['/config', entry.title])}
        availableRows={props.availableRows}
        items={settingEnumChoices(entry) ?? []}
        activeValue={typeof current === 'string' ? current : undefined}
        action="select"
        extraHints={RESET_HINTS}
        escape={BACK_HINT}
        onSelect={(value) => {
          commit(entry, value);
          backToList();
        }}
        onCancel={backToList}
      />
    );
  }

  if (editing) {
    const entry = editing;
    const isNumber = settingEditKind(entry) === 'number';
    const current = effective(entry);
    return (
      <TextEntryForm
        key={entry.key}
        title={joinFacts(['/config', entry.title])}
        initialValue={current == null ? '' : String(current)}
        placeholder={isNumber ? 'Enter a number' : 'Enter a value'}
        masked={false}
        rawSubmit
        extraHints={RESET_HINTS}
        onSubmit={(raw) => {
          const value = settingTextValue(entry, raw);
          if (value !== null) {
            // A value the setting refuses keeps the editor open, saying why.
            const parsed = Schema.decodeUnknownResult(entry.schema)(value);
            if (Result.isFailure(parsed)) return parsed.failure.message;
          }
          commit(entry, value);
          backToList();
          return undefined;
        }}
        onCancel={backToList}
      />
    );
  }

  const categoryEntries = TEXRA_SETTINGS.cliRows.filter(
    (entry) => entry.surfaces.cliConfig === category,
  );
  const items = buildConfigListItems(categoryEntries, effective);

  const handleSelect = (key: string): void => {
    const entry = categoryEntries.find((candidate) => candidate.key === key);
    if (!entry) return;
    switch (settingEditKind(entry)) {
      case 'boolean':
        commit(entry, !effective(entry));
        return;
      case 'skills':
        setMode({ kind: 'skills' });
        return;
      case 'enum':
      case 'string':
      case 'number':
        setMode({ kind: 'list', category, editing: entry });
        return;
      case 'readonly':
        // Read-only rows are disabled in the list and never reach here.
        return;
    }
  };

  return (
    <ListForm
      title={joinFacts(['/config', CONFIG_CATEGORY_LABELS[category]])}
      availableRows={props.availableRows}
      items={items}
      action="toggle / edit / open"
      escape={BACK_HINT}
      onSelect={handleSelect}
      onCancel={backToCategories}
    />
  );
}
