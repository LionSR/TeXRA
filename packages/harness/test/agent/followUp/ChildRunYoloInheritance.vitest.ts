// Third-party imports
import { HashMap } from 'effect';
import { describe, expect, it } from 'vitest';

import {
  type ApprovalGrants,
  type RunId,
  type ApprovalGrantSource,
} from '@texra-ai/worldline/schemas';
import { humanGrant, inheritedGrants } from '@agent/runtime/runGrants';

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
  it("gives a child its parent's value for a kind it does not decide", () => {
    const view = rows({
      parent: { grants: commands },
      child: { parent: 'parent' },
    });
    expect(resolveBypass(ancestry(view, runId('child')), 'bash')).toBe(true);
    expect(inheritedGrants(view, runId('child')).own).toEqual({ bash: 'on' });
  });
});
