// Third-party imports
import { layer } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { expect } from 'vitest';

// Local imports
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { setupCredentialReport } from '@texra/tools/setup/ProbeEnvironmentTool';

/** The process over a host that holds a ChatGPT session naming its
 *  account, the account in use. */
const perTest = Layer.provideMerge(
  SessionGraph.layer,
  FakeHost.layer({
    // The plan is turned off, so the status is read without routing to it.
    config: { 'chatgptCodex.preferSubscription': false },
    secrets: {
      'auth.chatgpt.active': 'k1',
      'auth.chatgpt.account.k1': JSON.stringify({
        accessToken: 'access-token',
        refreshToken: 'refresh-token',
        expiresAtMs: 0,
        email: 'researcher@example.com',
        accountId: 'account-private-id',
      }),
    },
  }),
);

layer(perTest, { buildPerTest: true })('shared setup capabilities', (it) => {
  it.effect(
    'does not expose ChatGPT account identifiers through setup tools',
    () =>
      Effect.gen(function* () {
        const { chatGptSubscription: status } = yield* setupCredentialReport(
          (yield* FakeHost).roots.config,
        );

        expect(status).toMatchObject({ signedIn: true });
        expect(status).not.toHaveProperty('account');
        expect(JSON.stringify(status)).not.toContain('researcher@example.com');
        expect(JSON.stringify(status)).not.toContain('account-private-id');
      }),
  );
});
