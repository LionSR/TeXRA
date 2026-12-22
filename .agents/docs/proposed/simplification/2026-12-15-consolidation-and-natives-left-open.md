# Duplicated logic and hand-written natives: open items

Date: 2026-12-15
Status: proposed

Origin: the scheduled audit for duplicated logic and for hand-written
versions of what the standard library, Effect, Node or the test runner
provide, which ran on most days from 2026-11-21 to 2026-12-15. Its declined
candidates are in `.agents/docs/refuted-candidates.json`.

## Open

### Needs a run or a check, no decision

2. **`TuiApprovalRetry.vitest.ts` captures stderr inside one test**
   (`src/test-kernel/cli/TuiApprovalRetry.vitest.ts`), with its own
   `spyOnStreamWrite` call. `useCapturedStdio`
   (`src/test-kernel/cli/fixtures/streamWriteSpy.ts`) would capture for
   every test of a suite that mounts Ink, so the swap wants the TUI's own
   check.
