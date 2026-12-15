// Third-party imports
import { HashMap } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  type ApprovalGrants,
  type RunId,
  type ApprovalGrantSource,
} from '@texra-ai/worldline/schemas';
import {
  goalGrant,
  humanGrant,
  inheritedGrants,
} from '@agent/runtime/runGrants';

// Local imports
import {
  ancestry,
  NO_APPROVAL_GRANTS,
  resolveBypass,
} from '@shared/approvalBypassKind';

/** A fixture run id: these suites name runs (`child`, `parent`) rather than
 *  minting hex ids, and the grants under test only compare them. */
// cast: a readable name stands in for a run id the code only compares.
const runId = (name: string): RunId => name as RunId;

function rows(
  runs: Record<string, { parent?: string; grants?: ApprovalGrants }>,
): ApprovalGrantSource {
  return {
    runs: HashMap.fromIterable(
      Object.entries(runs).map(([id, run]) => [
        runId(id),
        {
          parentId: run.parent === undefined ? null : runId(run.parent),
          grants: run.grants ?? NO_APPROVAL_GRANTS,
        },
      ]),
    ),
  };
}

const commands = humanGrant(['bash'], true)(NO_APPROVAL_GRANTS);

describe('child subagent stream approval inheritance', () => {
  it("carries a goal's grant to descendants while the edge stands, never past it", () => {
    const goal = goalGrant(['bash'])(NO_APPROVAL_GRANTS);
    const view = rows({
      parent: { grants: goal },
      child: { parent: 'parent' },
    });
    expect(resolveBypass(ancestry(view, runId('child')), 'bash')).toBe('goal');
    expect(inheritedGrants(view, runId('child'))).toEqual(NO_APPROVAL_GRANTS);
  });

  it("follows the parent's later human value past a goal a resume ended (#13839)", () => {
    // The child's activation ended its parent's goal grant for it: derived,
    // not a human's `off`.
    const resumed: ApprovalGrants = { own: { bash: 'parent' }, goal: [] };
    const underGoal = rows({
      parent: { grants: goalGrant(['bash'])(NO_APPROVAL_GRANTS) },
      child: { parent: 'parent', grants: resumed },
    });
    expect(
      resolveBypass(ancestry(underGoal, runId('child')), 'bash'),
    ).toBeNull();
    const humanOn = rows({
      parent: { grants: commands },
      child: { parent: 'parent', grants: resumed },
    });
    expect(resolveBypass(ancestry(humanOn, runId('child')), 'bash')).toBe(
      'human',
    );
    expect(inheritedGrants(humanOn, runId('child')).own).toEqual({
      bash: 'on',
    });
  });
});
