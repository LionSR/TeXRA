// `/skills` form. It lists the enabled skills from the same source registry
// that feeds prompt injection; a selection is the skill's name, which the
// next message carries and the session renders.

import { Text } from 'ink';
import { Effect } from 'effect';

import { Skills, type SkillLoadIssue } from '@texra-ai/worldline/host';
import { joinFacts, type SkillDisplayItem } from '@texra-ai/worldline/schemas';
import { skillLoadIssuesLabel } from '@ui/copy/skills';
import { readCliSkillsOffNotice } from '@cli/runtime/skills';
import { ToneLine } from '@cli/tui/ui/ToneLine';

import { AsyncListForm } from './_shared/ListForm';
import { useChatProcess } from '../chatProcess';

interface SkillsListFormProps {
  readonly availableRows: number;
  /** Called with the selected skill's name. */
  readonly onSelect: (name: string) => void;
  readonly onClose: () => void;
}

interface SkillsListData {
  readonly skills: readonly SkillDisplayItem[];
  readonly issues: readonly SkillLoadIssue[];
  readonly offHint: string | undefined;
}

function skillIssueSummaryDetail(
  result: SkillsListData,
): React.JSX.Element | undefined {
  if (result.issues.length === 0 && result.offHint === undefined) {
    return undefined;
  }
  return (
    <>
      {result.offHint === undefined ? null : (
        <Text dimColor wrap="truncate-end">
          {result.offHint}
        </Text>
      )}
      {result.issues.length === 0 ? null : (
        <ToneLine
          tone="warning"
          text={skillLoadIssuesLabel(result.issues.length)}
        />
      )}
    </>
  );
}

export function SkillsListForm(props: SkillsListFormProps): React.JSX.Element {
  const { roots } = useChatProcess();
  return (
    <AsyncListForm<SkillsListData, SkillDisplayItem>
      title="/skills"
      loadingLabel="Loading skills…"
      load={() =>
        Effect.gen(function* () {
          const result = yield* Skills.enabled(roots);
          return {
            ...result,
            offHint: readCliSkillsOffNotice(roots.config, '/config'),
          };
        })
      }
      list={(result) => ({
        items: {
          values: result.skills,
          display: ({ name, label, description }) => ({
            label: name,
            description: joinFacts([label, description]),
          }),
        },
        detail: skillIssueSummaryDetail(result),
        compactDetail: skillIssueSummaryDetail(result),
      })}
      availableRows={props.availableRows}
      emptyMessage="No skills yet. Add one under .texra/skills in this project or in your home directory, then reopen /skills."
      action="activate"
      onSelect={(skill) => props.onSelect(skill.name)}
      onCancel={props.onClose}
    />
  );
}
