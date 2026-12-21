// Third-party imports
import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { describe, expect } from 'vitest';

// Local imports
import { AppSignals, Secrets, Settings } from '@texra-ai/worldline/plugins';
import { DISABLED_SKILLS_SETTING } from '@texra-ai/worldline/schemas';
import { FakeSecrets } from '@test/support/FakePlatform';
import { makeFakeSettingsStores } from '@test/support/settingsStoresFake';
import { setSkillEnabled } from '@texra/controllers/settingsView/stateSettingWrite';

describe('setSkillEnabled', () => {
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
