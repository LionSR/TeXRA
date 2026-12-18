// Interactive wizard for `texra init`. A small multi-step picker on the list
// form the `/` pickers paint (as `texra config` is): one question per
// screen, Esc cancels. Returns the collected answers, or `undefined` when
// the user backs out. Pure config logic lives in runtime/initConfig.

import { Effect } from 'effect';
import { useApp, useWindowSize } from 'ink';
import { useState } from 'react';

import type { SelectItem } from '@cli/tui/ui/Select';
import { renderCliPrompt } from '@cli/tui/renderCliPrompt';
import {
  CLI_OUTPUT_FORMAT_DEFAULT,
  CLI_OUTPUT_FORMATS,
  type CliOutputFormat,
} from '@texra/shared/cliOutputFormat';
import {
  CLI_MODEL_SETTING,
  CLI_OUTPUT_FORMAT_SETTING,
} from '@texra/shared/settings/texraSettings';
import type { InitAnswers } from '../runtime/platform/initConfig';
import { isModelOptionAvailable, joinFacts } from '@texra-ai/worldline/schemas';
import type { ModelOptionData } from '@texra/shared/pickerOptions';
import { cliModelStatus } from '../runtime/models/modelAccess';
import { CANCEL_HINT } from '@cli/tui/ui/KeyHints';
import { ListForm } from '../chat/tui/forms/_shared/ListForm';

interface InitWizardOptions {
  readonly models: readonly ModelOptionData[];
  /** The model the picker opens on: the one `--yes` would write. */
  readonly defaultModel: string;
  readonly colorEnabled: boolean;
}

interface InitWizardResult {
  readonly answers: InitAnswers;
  readonly gitignore: boolean;
}

const OUTPUT_DESCRIPTIONS: Record<CliOutputFormat, string> = {
  text: 'human-readable text',
  json: 'a single JSON object',
  ndjson: 'newline-delimited JSON stream',
};

const STEPS = Object.freeze(['model', 'output', 'gitignore'] as const);
type Step = (typeof STEPS)[number];

const STEP_TITLES: Record<Step, string> = {
  model: CLI_MODEL_SETTING.title,
  output: CLI_OUTPUT_FORMAT_SETTING.title,
  gitignore: 'Add .texra/ to .gitignore?',
};

/** The answers collected so far, by the step that asks next. */
type WizardState =
  | { readonly step: 'model' }
  | { readonly step: 'output'; readonly model: string }
  | { readonly step: 'gitignore'; readonly answers: InitAnswers };

function initWizardModelSelectItems(
  models: readonly ModelOptionData[],
): ReadonlyArray<SelectItem<string>> {
  const hasAvailableModel = models.some(isModelOptionAvailable);
  return models.map((model) => {
    const available = isModelOptionAvailable(model);
    const status = cliModelStatus(model);
    return {
      value: model.value,
      label: model.label || model.value,
      description: available ? status : `${status} (unavailable now)`,
      disabled: hasAvailableModel && !available,
    };
  });
}

interface WizardAppProps {
  readonly options: InitWizardOptions;
}

function WizardApp(props: WizardAppProps): React.JSX.Element {
  const { exit } = useApp();
  const { rows } = useWindowSize();
  const [state, setState] = useState<WizardState>({ step: 'model' });

  const finish = (result: InitWizardResult | undefined): void => {
    exit(result);
  };
  // One question per screen: each step is the list form the `/` pickers
  // paint, keyed by its step so the next list opens on its own first row
  // (a key is never spread).
  const frame = {
    title: 'texra init',
    compactTitle: joinFacts(['texra init', STEP_TITLES[state.step]]),
    description: joinFacts([
      `Step ${STEPS.indexOf(state.step) + 1}/${STEPS.length}`,
      STEP_TITLES[state.step],
    ]),
    availableRows: rows,
    selectMarginTop: 1,
    action: 'select',
    escape: CANCEL_HINT,
    onCancel: () => finish(undefined),
  };

  switch (state.step) {
    case 'model':
      return (
        <ListForm
          key={state.step}
          {...frame}
          activeValue={props.options.defaultModel}
          items={initWizardModelSelectItems(props.options.models)}
          onSelect={(model) => setState({ step: 'output', model })}
        />
      );
    case 'output':
      return (
        <ListForm
          key={state.step}
          {...frame}
          items={CLI_OUTPUT_FORMATS.map((format) => ({
            value: format,
            label: format,
            description:
              format === CLI_OUTPUT_FORMAT_DEFAULT
                ? `${OUTPUT_DESCRIPTIONS[format]} (default)`
                : OUTPUT_DESCRIPTIONS[format],
          }))}
          onSelect={(outputFormat) =>
            setState({
              step: 'gitignore',
              answers: { model: state.model, outputFormat },
            })
          }
        />
      );
    case 'gitignore':
      return (
        <ListForm
          key={state.step}
          {...frame}
          items={[
            {
              value: true,
              label: 'Yes',
              description: 'keep local config out of git',
            },
            {
              value: false,
              label: 'No',
              description: 'leave .gitignore unchanged',
            },
          ]}
          onSelect={(gitignore) =>
            finish({ answers: state.answers, gitignore })
          }
        />
      );
  }
}

export function runInitWizard(
  options: InitWizardOptions,
): Effect.Effect<InitWizardResult | undefined> {
  return renderCliPrompt<InitWizardResult>(<WizardApp options={options} />, {
    stdout: process.stdout,
    stderr: process.stderr,
    colorEnabled: options.colorEnabled,
  });
}
