// Third-party imports
import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe, expect } from 'vitest';

// Local imports
import { AppSignals, Secrets, Settings } from '@texra-ai/worldline/plugins';
import { DISABLED_SKILLS_SETTING } from '@texra-ai/worldline/schemas';
import { FakeSecrets } from '@test/support/FakePlatform';
import { makeFakeSettingsStores } from '@test/support/settingsStoresFake';
import {
  applyStateSettingUpdate,
  setSkillEnabled,
} from '@texra/controllers/settingsView/stateSettingWrite';
import { LATEXDIFF_MATH_MARKUP_SETTING } from '@texra/shared/settings/latexdiffSettings';

describe('applyStateSettingUpdate', () => {
  it.effect('uses null as an explicit reset', () =>
    Effect.gen(function* () {
      const fake = makeFakeSettingsStores();
      const roots = { ...fake.stores, workspace: '/workspace' };

      yield* applyStateSettingUpdate(
        LATEXDIFF_MATH_MARKUP_SETTING,
        'fine',
        roots,
      );
      expect(
        yield* fake.workspaceState.get(LATEXDIFF_MATH_MARKUP_SETTING.key),
      ).toBeDefined();

      expect(
        yield* applyStateSettingUpdate(
          LATEXDIFF_MATH_MARKUP_SETTING,
          null,
          roots,
        ),
      ).toMatchObject({ kind: 'applied' });
      expect(
        yield* fake.workspaceState.get(LATEXDIFF_MATH_MARKUP_SETTING.key),
      ).toBeUndefined();
    }).pipe(
      Effect.provide(AppSignals.layer),
      Effect.provideService(Secrets, new FakeSecrets()),
    ),
  );

  it.effect('toggles a skill over the stored list, not a stale copy', () =>
    Effect.gen(function* () {
      const fake = makeFakeSettingsStores();
      const roots = { ...fake.stores, workspace: '/workspace' };
      // Written after a surface last read the list: a toggle keeps it.
      yield* Settings.set(roots, DISABLED_SKILLS_SETTING, ['first']);

      yield* setSkillEnabled(DISABLED_SKILLS_SETTING, 'second', false, roots);
      expect(yield* Settings.get(roots, DISABLED_SKILLS_SETTING)).toEqual([
        'first',
        'second',
      ]);
      yield* setSkillEnabled(DISABLED_SKILLS_SETTING, 'first', true, roots);
      expect(yield* Settings.get(roots, DISABLED_SKILLS_SETTING)).toEqual([
        'second',
      ]);
    }).pipe(
      Effect.provide(AppSignals.layer),
      Effect.provideService(Secrets, new FakeSecrets()),
    ),
  );
});
