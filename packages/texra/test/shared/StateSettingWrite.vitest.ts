// Third-party imports
import { NodeFileSystem } from '@effect/platform-node';
import { it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { describe, expect } from 'vitest';

// Local imports
import { AppSignals, Secrets, Settings } from '@texra-ai/worldline/plugins';
import { DISABLED_SKILLS_SETTING } from '@texra-ai/worldline/schemas';
import { fakeConfig, FakeSecrets } from '@test/support/FakePlatform';
import { setSkillEnabled } from '@texra/controllers/settingsView/stateSettingWrite';

describe('setSkillEnabled', () => {
  it.effect('toggles a skill over the stored list, not a stale copy', () =>
    Effect.gen(function* () {
      const config = fakeConfig();
      const roots = { config, workspace: '/workspace' };
      // Written after a surface last read the list: a toggle keeps it.
      yield* Settings.set(config, DISABLED_SKILLS_SETTING, ['first']);

      yield* setSkillEnabled(DISABLED_SKILLS_SETTING, 'second', false, roots);
      expect(Settings.get(config, DISABLED_SKILLS_SETTING)).toEqual([
        'first',
        'second',
      ]);
      yield* setSkillEnabled(DISABLED_SKILLS_SETTING, 'first', true, roots);
      expect(Settings.get(config, DISABLED_SKILLS_SETTING)).toEqual(['second']);
    }).pipe(
      Effect.provide(Layer.merge(AppSignals.layer, NodeFileSystem.layer)),
      Effect.provideService(Secrets, new FakeSecrets()),
    ),
  );
});
