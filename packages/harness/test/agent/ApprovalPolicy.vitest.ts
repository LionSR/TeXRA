import { describe, expect, it } from 'vitest';

import { decideApproval } from '@agent/runtime/requests';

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
