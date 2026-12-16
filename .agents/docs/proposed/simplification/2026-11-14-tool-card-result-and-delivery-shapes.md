# A tool's result carries its commit instructions: open items

Date: 2026-11-14
Status: proposed
Origin: findings 1 to 3 of the 2026-11-14 scheduled data-structure audit.
The tool card's typed result landed, and a union for a child's delivery was
compared and declined (`DELIVERY-union-on-family-and-outcome` in
`.agents/docs/refuted-candidates.json`). This note keeps the one finding
still open; the audit's trace is in git history.

## Open

1. **`facts` and `consumedFollowUps` are fields of the tool's result.**
   They are instructions for the commit, never stored with the result: the
   stored fields are their own struct in
   `packages/harness/src/shared/schemas/toolResult.ts`, and the tool's result
   extends it with them. Dispatch
   (`packages/harness/src/agent/runtime/loop/toolUseDispatch.ts`) reads them
   off the result and drops them when it stores it. A tool's `execute`
   return is the published plugin contract, so moving them changes every
   tool or adds a second return shape. Decision, between two candidates:
   - `execute` returns `{ result, facts?, consumedFollowUps? }`: one shape,
     every tool edited;
   - the call states them through its `ToolContext` and dispatch reads them
     when it commits: no return change, but a collector the call writes to,
     which `packages/harness/AGENTS.md` "Event channels and cards" argues
     against.
