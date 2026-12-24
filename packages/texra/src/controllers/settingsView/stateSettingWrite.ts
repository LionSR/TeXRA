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
import { Effect, Schema } from 'effect';

import { setCodingPlanPreference } from '@texra/controllers/modelAccess/modelAccessPreference';
import { CODING_PLAN_SUBSCRIPTIONS } from '@texra/shared/model/codingPlans';
import { ACCOUNT_OUTCOME } from '@ui/copy/accountAuth';

import type { TexraSettingRow } from '@texra/shared/settings/settingSurfaces';
import { isProjectSetting } from '@texra/shared/settingsView/settingRows';
import type { StateSettingValue } from '@texra/shared/settingsView/settingsViewMessages';

/** A row the write path accepts: any catalog row, with TeXRA's write
 *  effect when it has one. */
export type WritableRow = SettingRow &
  Pick<TexraSettingRow, 'invalidatesModelOptions'>;

/**
 * A setting write that did not land. `message` is the one sentence every
 * surface shows; `shownAs` is `notice` when the person can fix it (open a
 * folder, add a key) and `alert` when the value was invalid or the write
 * failed.
 */
export class SettingWriteFailed extends Schema.TaggedError<SettingWriteFailed>()(
  'SettingWriteFailed',
  {
    message: Schema.String,
    shownAs: Schema.Literals(['notice', 'alert']),
    cause: Schema.optional(Schema.Defect()),
  },
) {}

const writeAlert = (sentence: string) => (cause: unknown) =>
  new SettingWriteFailed({
    message: formatError(sentence, cause),
    shownAs: 'alert',
    cause,
  });

/**
 * Host-neutral write path for a catalog-backed setting: guard, persist, and
 * announce `modelAccessChanged` for a row whose change re-routes models. The
 * extension and desktop `updateStateSetting` procedure and the
 * CLI `/config` panel call it, and each caller adds its UI feedback and its
 * repaint.
 * A coding plan's switch goes through `setCodingPlanPreference`, the one
 * writer of that preference.
 */
export const applyStateSettingUpdate = Effect.fn('applyStateSettingUpdate')(
  function* (
    entry: WritableRow,
    value: StateSettingValue,
    roots: Pick<WorkspaceRoots, 'config' | 'workspace'>,
  ): Effect.fn.Return<void, SettingWriteFailed, AppSignals | Secrets> {
    const decoded =
      value === null
        ? null
        : yield* Schema.decodeUnknownEffect(entry.schema)(value).pipe(
            Effect.mapError(writeAlert(`Invalid value for "${entry.title}"`)),
          );
    if (isProjectSetting(entry) && roots.workspace === undefined)
      return yield* new SettingWriteFailed({
        message: `Open a project folder before changing "${entry.title}".`,
        shownAs: 'notice',
      });
    const failed = writeAlert(`Failed to update “${entry.title}”`);
    const plan = CODING_PLAN_SUBSCRIPTIONS.find(
      ({ preference }) => preference.key === entry.key,
    );
    if (plan !== undefined && typeof decoded === 'boolean') {
      const outcome = yield* setCodingPlanPreference(
        roots.config,
        plan,
        decoded,
      ).pipe(Effect.mapError(failed));
      if (outcome === 'needs-key')
        return yield* new SettingWriteFailed({
          message: ACCOUNT_OUTCOME.planNeedsKey(
            entry.title,
            providerDisplayName(plan.apiProvider),
          ),
          shownAs: 'notice',
        });
      return;
    }
    yield* (
      decoded === null
        ? Settings.reset(roots.config, entry)
        : Settings.set(roots.config, entry, decoded)
    ).pipe(
      Effect.andThen(
        entry.invalidatesModelOptions
          ? emitAppSignal('modelAccessChanged', undefined)
          : Effect.void,
      ),
      // A settings view closed during the write still announces what it wrote.
      Effect.uninterruptible,
      Effect.mapError(failed),
    );
  },
);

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
): Effect.Effect<void, SettingWriteFailed, AppSignals | Secrets> {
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
