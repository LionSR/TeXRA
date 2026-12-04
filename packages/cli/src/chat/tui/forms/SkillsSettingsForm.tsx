import { Text } from 'ink';
import { Effect } from 'effect';

import {
  ActiveSkillSourceScopeSchema,
  type ActiveSkillSourceScope,
  type SkillDisplayItem,
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
  formatResultCount,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { Skills } from '@texra-ai/worldline/host';
import { Settings } from '@texra-ai/worldline/plugins';
import { setSkillEnabled } from '@texra/controllers/settingsView/stateSettingWrite';
import { enabledLabel } from '@ui/copy/format';
import { skillSourceToggleLabel } from '@ui/copy/skills';

import { AsyncListForm } from './_shared/ListForm';
import { useChatProcess } from '../chatProcess';

type SkillToggle =
  | { readonly kind: 'source'; readonly scope: ActiveSkillSourceScope }
  | {
      readonly kind: 'skill';
      readonly name: string;
      readonly enabled: boolean;
    };

interface SkillsSettingsData {
  readonly skills: SkillDisplayItem[];
  readonly disabledScopes: readonly ActiveSkillSourceScope[];
  readonly issueCount: number;
}

interface SkillsSettingsFormProps {
  readonly availableRows: number;
  readonly onClose: () => void;
}

export function SkillsSettingsForm(
  props: SkillsSettingsFormProps,
): React.JSX.Element {
  const { roots } = useChatProcess();
  return (
    <AsyncListForm<SkillsSettingsData, SkillToggle>
      title={joinFacts(['/config', 'Skills'])}
      loadingLabel="Loading skills…"
      load={() =>
        Effect.gen(function* () {
          const result = yield* Skills.display(roots);
          return {
            skills: result.skills,
            disabledScopes: yield* Settings.get(
              roots,
              DISABLED_SKILL_SOURCES_SETTING,
            ),
            issueCount: result.issues.length,
          };
        })
      }
      list={(data) => ({
        items: [
          ...ActiveSkillSourceScopeSchema.literals.map((scope) => ({
            value: { kind: 'source' as const, scope },
            label: skillSourceToggleLabel(scope),
            description: enabledLabel(!data.disabledScopes.includes(scope)),
          })),
          ...data.skills.map((skill) => ({
            value: {
              kind: 'skill' as const,
              name: skill.name,
              enabled: skill.enabled,
            },
            label: skill.name,
            description: joinFacts([
              skill.label,
              enabledLabel(skill.enabled),
              skill.description,
            ]),
            disabled: skill.locked,
          })),
        ],
        detail:
          data.issueCount > 0 ? (
            <Text dimColor>
              {formatResultCount(data.issueCount, 'skill load issue')}
            </Text>
          ) : undefined,
      })}
      availableRows={props.availableRows}
      description="Toggle skills for this project."
      action="toggle"
      onSelect={(toggle, { data, update }) => {
        const write =
          toggle.kind === 'source'
            ? setSkillEnabled(
                DISABLED_SKILL_SOURCES_SETTING,
                toggle.scope,
                data.disabledScopes.includes(toggle.scope),
                roots,
              )
            : setSkillEnabled(
                DISABLED_SKILLS_SETTING,
                toggle.name,
                !toggle.enabled,
                roots,
              );
        update(
          Effect.flatMap(write, (result) =>
            result.kind === 'failed' ? Effect.fail(result.error) : Effect.void,
          ),
        );
      }}
      onCancel={props.onClose}
    />
  );
}
