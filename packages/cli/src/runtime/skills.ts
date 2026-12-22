// Third-party imports
import { Effect } from 'effect';

// Local imports - skills
import type { SkillLoadIssue } from '@texra-ai/worldline/host';
import { Settings, type SettingsStores } from '@texra-ai/worldline/plugins';
import {
  AGENT_SKILLS_ENABLED_SETTING,
  collapseWhitespace,
  type SkillDisplayItem,
} from '@texra-ai/worldline/schemas';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';

// Local imports - terminal
import { safeTerminalText } from './terminal/terminalText';

/**
 * The notice a skill listing leads with while `texra.skills.enabled` is off:
 * listed skills are then not offered to agents, and a listing must not read
 * as if they were. It names the setting as the config file and
 * `texra config show` spell it. `undefined` when skills are on; `enableWith`
 * names the control the caller's surface has.
 */
export function readCliSkillsOffNotice(
  stores: SettingsStores,
  enableWith: string,
) {
  return Effect.map(
    Settings.get(stores, AGENT_SKILLS_ENABLED_SETTING),
    (enabled) =>
      enabled
        ? undefined
        : `Agents do not pick skills themselves (${TEXRA_SETTINGS.catalog.storedKey(AGENT_SKILLS_ENABLED_SETTING.key)} is off; ${enableWith} turns it on). One you activate with /skills still applies.`,
  );
}

export function formatCliSkillIssue(issue: SkillLoadIssue): string {
  const location = issue.path ? ` (${issue.path})` : '';
  return `${issue.severity}: ${issue.message}${location}`;
}

export function formatCliSkillList(
  skills: readonly SkillDisplayItem[],
): string {
  if (skills.length === 0) return 'No skills found.';
  return skills
    .map(
      // A description is the text of a skill file anyone may have written.
      ({ scope, name, description }) =>
        `${scope}\t${name}\t${collapseWhitespace(safeTerminalText(description))}`,
    )
    .join('\n');
}
