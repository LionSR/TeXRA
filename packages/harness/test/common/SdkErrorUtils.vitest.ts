// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports
import { RouteUnavailable } from '@texra-ai/worldline';
import { modelFailureOf } from '@common/errors/sdkError/providerErrorFormat';

describe('a subscription that cannot bill', () => {
  // A host words a lapsed session (which switch, which sign-in) from what
  // the run records with the failure; composed into the harness's plain
  // message, the facts were lost to every stored row and notice.
  it('is recorded with its route, its sign-in need and the session failure', () => {
    const lapsed = new RouteUnavailable({
      message: 'The refresh token was revoked.',
      session: { route: 'chatgpt-subscription', needsReauth: true },
    });

    expect(modelFailureOf(lapsed, 'openai')).toStrictEqual({
      source: 'route',
      provider: 'openai',
      message: 'The refresh token was revoked.',
      session: { route: 'chatgpt-subscription', needsReauth: true },
    });
  });
});
