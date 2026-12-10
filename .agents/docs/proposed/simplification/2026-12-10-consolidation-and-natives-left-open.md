# Consolidation and natives: what the 2026-12-10 audit left open

Date: 2026-12-10
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or Node provide. It ran a duplicate
scan over normalized five-line windows of every tracked source and script
file (tests and the harness examples left out) and a scan for function
names defined in more than one file, then read each pair.

Landed in the PR that adds this note:

- **The approval controller stages a tool edit's copies; a host keeps its
  view.** Since 2026-12-08 both hosts staged through `stageApprovalFiles`,
  yet each still wrapped it in the same host class and preview class pair
  (`stagePreview`, two path getters, constructor plumbing): the residual
  cluster of the 2026-11-24 note. The controller
  (`packages/texra/src/controllers/approval/ToolEditApprovalController.ts`)
  now acquires the staged copies as the request's scoped resource, and
  `ToolEditApprovalHost` is `showDiff`, `openProposed`,
  `readProposedContent` and `close` over that data
  (`desktopToolEditApprovalHost`, `vscodeToolEditApprovalHost`). The desktop
  suite records staged requests from its fake `openDiff` instead of a spy on
  `stagePreview`, so every window it opens is focused.

## Open

The open items of the 2026-12-07 note are unchanged.

## Checked and declined

- **`firstSentence` in `packages/harness/src/tools/codemode/declarations.ts`
  and `packages/texra/src/ui/copy/delegationApproval.ts`**: the app's
  collapses whitespace for a card and the harness's stops at a newline for a
  doc comment; sharing one would make the harness export an internal
  helper through a public entry for four lines.
- **`stringField` / `numberField` in `packages/llm/src/api/failureReply.ts`
  and `packages/llm/src/providers/planUsage.ts`**: the plan-usage readers
  take several keys and accept numeric strings; the failure reader takes
  one key and finite numbers only.
- **`causeChain` in the harness and in `packages/llm/src/api/verdict.ts`**:
  llm cannot import the harness, and the llm walk follows `cause` only,
  where the harness's also enters `AggregateError`s.
