import { describe, expect, it } from 'vitest';

import { decideApproval } from '@agent/runtime/runGrants';

const UNPRESENTABLE =
  'Interactive approval requires a prompt; this run cannot present one.';

describe('TeXRA approval policy', () => {
  it.each([
    ['ask', false, false, { action: 'deny', reason: UNPRESENTABLE }],
    ['ask', true, false, 'allow'],
  ] as const)(
    'decides an operation under %s with granted=%s, canPresent=%s as %j',
    (policy, granted, canPresent, expected) => {
      expect(
        decideApproval({
          policy,
          canPresent,
          ask: { kind: 'operation', granted, hook: undefined },
        }),
      ).toEqual(expected);
    },
  );

  // A PreToolUse hook's `allow` answers the prompt, so a run that cannot
  // present one still runs the call.
  it('allows an operation a hook allowed on a host that cannot prompt', () => {
    expect(
      decideApproval({
        policy: 'ask',
        canPresent: false,
        ask: { kind: 'operation', granted: false, hook: 'allow' },
      }),
    ).toBe('allow');
  });

  it.each([
    [
      { policy: 'yolo', canPresent: true },
      'User question requires human input; yolo mode cannot synthesize an answer.',
    ],
    [{ policy: 'ask', canPresent: false }, UNPRESENTABLE],
  ] as const)('denies a question (%j) with %j', (input, reason) => {
    expect(decideApproval({ ...input, ask: { kind: 'question' } })).toEqual({
      action: 'deny',
      reason,
    });
  });
});
