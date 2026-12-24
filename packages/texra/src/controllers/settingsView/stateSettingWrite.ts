// The one write path every settings surface goes through: the extension and
// desktop settings views and the CLI `/config` panel.
//
// The write announces a row that re-routes models to the rest of the
// process, as `Settings` announces every write (`settingChanged`); a host
// owns only its own feedback. `applyStateSettingUpdate` owns the subtle
// boundary rules once:
//   - null explicitly resets a setting; every other value is decoded by
//     its row's schema, and the type has no absent value, which a row's
//     decoding default would silently turn into a written default,
//   - a write to the project's or the user's file for the project needs an
//     open folder,
//   - a coding plan's switch is a model-access preference, written by its
//     one operation, which turns it on only when the plan's key is set.
// Which rows a surface may write is the caller's: a settings view looks the
// webview's key up among the rows it renders, the CLI writes the rows its
// `/config` panel lists.

import {
  emitAppSignal,
  Settings,
  type AppSignals,
  type Secrets,
  type PerKeyLane,
  withPerKeyLane,
} from '@texra-ai/worldline/plugins';
import {
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
  formatError,
  type SettingRow,
} from '@texra-ai/worldline/schemas';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { providerDisplayName } from '@texra-ai/llm';
import { Effect, Result, Schema } from 'effect';

import { setCodingPlanPreference } from '@texra/controllers/modelAccess/modelAccessPreference';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';
import { ACCOUNT_OUTCOME } from '@ui/copy/accountAuth';

import { SettingsRequestFailed } from '@texra/controllers/settingsView/settingsHostBindings';
import type { TexraSettingRow } from '@texra/shared/settings/settingSurfaces';
import { isProjectSetting } from '@texra/shared/settingsView/settingRows';
import type { StateSettingValue } from '@texra/shared/settingsView/settingsViewMessages';

/** A row the write path accepts: any catalog row, with TeXRA's write
 *  effect when it has one. */
export type WritableRow = SettingRow &
  Pick<TexraSettingRow, 'invalidatesModelOptions'>;

/**
 * Outcome of {@link applyStateSettingUpdate}, for host-specific UI feedback.
 * A write that did not land carries the one sentence every surface shows,
 * and whether it is a `notice` (the person can fix it: open a folder, add a
 * key) or an `alert` (the value was invalid or the write failed).
 */
export type StateSettingUpdateResult =
  | { readonly kind: 'applied' }
  | {
      readonly kind: 'failed';
      readonly shownAs: 'notice' | 'alert';
      readonly error: SettingsRequestFailed;
    };

const invalidValue = (entry: WritableRow, error: unknown) =>
  ({
    kind: 'failed',
    shownAs: 'alert',
    error: new SettingsRequestFailed({
      message: formatError(`Invalid value for "${entry.title}"`, error),
      cause: error,
    }),
  }) as const;

const writeFailed = (entry: WritableRow, error: unknown) =>
  ({
    kind: 'failed',
    shownAs: 'alert',
    error: new SettingsRequestFailed({
      message: formatError(`Failed to update “${entry.title}”`, error),
      cause: error,
    }),
  }) as const;

/**
 * Host-neutral write path for a catalog-backed setting: guard, persist, and
 * announce `modelAccessChanged` for a row whose change re-routes models. The
 * extension and desktop `updateStateSetting` procedure and the
 * CLI `/config` panel call it, and each caller adds its UI feedback and its
 * repaint. A write that did not land returns as the `failed`
 * result.
 * A coding plan's switch goes through `setCodingPlanPreference`, the one
 * writer of that preference.
 */
export function applyStateSettingUpdate(
  entry: WritableRow,
  value: StateSettingValue,
  roots: Pick<WorkspaceRoots, 'config' | 'workspace'>,
): Effect.Effect<StateSettingUpdateResult, never, AppSignals | Secrets> {
  const parsed =
    value === null ? null : Schema.decodeUnknownResult(entry.schema)(value);
  if (parsed && !Result.isSuccess(parsed)) {
    return Effect.succeed(invalidValue(entry, parsed.failure));
  }
  if (isProjectSetting(entry) && roots.workspace === undefined) {
    return Effect.succeed({
      kind: 'failed',
      shownAs: 'notice',
      error: new SettingsRequestFailed({
        message: `Open a project folder before changing "${entry.title}".`,
      }),
    });
  }
  const plan = CODING_PLAN_SUBSCRIPTIONS.find(
    ({ preference }) => preference.key === entry.key,
  );
  if (plan !== undefined && typeof parsed?.success === 'boolean') {
    return setCodingPlanPreference(roots.config, plan, parsed.success).pipe(
      Effect.match({
        onSuccess: (outcome) =>
          outcome === 'needs-key'
            ? ({
                kind: 'failed',
                shownAs: 'notice',
                error: new SettingsRequestFailed({
                  message: ACCOUNT_OUTCOME.planNeedsKey(
                    entry.title,
                    providerDisplayName(plan.apiProvider),
                  ),
                }),
              } as const)
            : ({ kind: 'applied' } as const),
        onFailure: (error) => writeFailed(entry, error),
      }),
    );
  }
  const persist =
    parsed === null
      ? Settings.reset(roots.config, entry)
      : Settings.set(roots.config, entry, parsed.success);
  return persist.pipe(
    Effect.andThen(
      entry.invalidatesModelOptions
        ? emitAppSignal('modelAccessChanged', undefined)
        : Effect.void,
    ),
    // A settings view closed during the write still announces what it wrote.
    Effect.uninterruptible,
    Effect.match({
      onSuccess: () => ({ kind: 'applied' }) as const,
      onFailure: (error) => writeFailed(entry, error),
    }),
  );
}

/** A disabled-skills list: of skill names, or of skill source scopes. */
type SkillListRow =
  | typeof DISABLED_SKILLS_SETTING
  | typeof DISABLED_SKILL_SOURCES_SETTING;

/** The lists being written now. A lane leaves the map with its last
 *  writer, so the map is empty whenever no switch is in flight. */
const skillListLanes = new Map<string, PerKeyLane>();

/**
 * Switch `item` on or off in a disabled-skills list, over the list as stored
 * now rather than as a surface last read it. One read and write at a time
 * per list: two switches a surface issues at once would each read the list
 * without the other's item, and the later write would drop the earlier one.
 */
export function setSkillEnabled(
  row: SkillListRow,
  item: string,
  enabled: boolean,
  roots: Pick<WorkspaceRoots, 'config' | 'workspace'>,
): Effect.Effect<StateSettingUpdateResult, never, AppSignals | Secrets> {
  return Effect.suspend(() => {
    const disabled: readonly string[] = Settings.get(roots.config, row);
    return applyStateSettingUpdate(
      row,
      enabled
        ? disabled.filter((candidate) => candidate !== item)
        : [...new Set([...disabled, item])],
      roots,
    );
  }).pipe(withPerKeyLane(skillListLanes, row.key));
}
