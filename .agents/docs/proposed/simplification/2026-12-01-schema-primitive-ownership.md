# Schema primitive ownership: what the 2026-12-01 audit landed and left

Date: 2026-12-01
Status: proposed

Origin: the scheduled audit for the largest ad hoc or messy areas. A
`debt-audit` run (16 agents) over the tool input/output schema surface
(`packages/harness/src/tools`, `packages/harness/src/shared/schemas`,
`packages/texra/src/tools`) scouted six seams, generated and ranked
candidates, and adversarially verified the top four. The area is heavily
worked: of four verified candidates, one is a real net gain and three are
washes that nonetheless remove a dual or continue a documented open finding.
These landed in the PR that adds this note:

1. **A dead second byte-stripper deleted.** `FinishedToolResultSchema.files`
   (`packages/harness/src/shared/schemas/toolResult.ts`) decoded each file
   through `FinishedFileSchema` → `FinishedFileMetadataSchema`: a `decodeTo`
   transform that drops `base64Data`/`bytes` and a `StructWithRest` that keeps
   whatever other keys a tool attached as JSON. But the only writer,
   `storedResult` (`toolUseDispatch.ts`, one call site), is fed only
   `extractToolAttachments`'s `sanitizedResult`, whose `files` are already
   rebuilt as `{ path, mimeType, description? }` — no bytes, no digest, no
   extra keys. So the schema's strip-and-retain was dead work on an
   already-stripped value, and the two even disagreed on extra-key retention
   (the projection drops them, the schema kept them), masked only because the
   projection always ran first. `files` now reuses the file-local
   `FileReferenceFieldsSchema`; the two derived schemas, their ~20-line doc
   comment and the transform, and the now-unused `SchemaGetter` import are
   gone (−31 LoC, −2 named schemas). Verified: no reader reads `digest` or an
   extra key off `result.files`. **Needs your eye:** this is a persisted/wire
   schema (`tool.result` row, `trace.json`, the `ScriptTool` `EndedTurn`
   error). The stored encoded form is byte-identical for 1.0 rows, and 1.0
   keeps no compatibility with earlier persisted rows, so the change is
   bounded safe; it is its own commit so it can be dropped.

2. **`OneBasedLineSchema`: one owner for the 1-based editor coordinate.**
   `Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))` was restated at six
   sites (`formatting.ts`, `DiagnosticsTool.ts`, `InlineCommentTool.ts` line +
   endLine, `LspTools.ts` line + column) with no owner, though
   `nonNegativeInt.ts` already owns the sibling int primitives and reaches
   every consumer through `@texra-ai/worldline/schemas`. A single exported
   `OneBasedLineSchema` that keeps `minimum: 1` replaces them, so every tool's
   model-facing JSON Schema is byte-identical. This continues finding #3 of
   `2026-11-30-consolidation-and-natives-left-open.md`. The `>= 1` _count_
   sites (`grep.ts` `head_limit`, `traceEvent.ts` `elided`) and the 0-based
   `LspPositionSchema` are deliberately excluded.

3. **A non-negative/positive FLOAT owner, and the money `Number`-vs-`Finite`
   dual converged.** The int bound had a clean owner but the float bound had
   none, so USD money was `Schema.Number.check(>= 0)` at `usage.ts` (`cost`),
   `scriptDelivery.ts` (`costUsd`) and `contextManagement.ts`
   (`UtilizationSchema`) but `Schema.Finite` at `sessionEvent.ts`
   (`SpendCapUsd`) and `usageLog.ts` (`listCost`). `Schema.Number` admits
   `NaN`/`Infinity`, which a cost or a ratio never is. New
   `NonNegativeFiniteSchema` and `PositiveFiniteSchema` beside the int owner
   now own these; `UtilizationSchema` is deleted, `CommitOrdinalSchema` and
   `SpendCapUsdSchema` become aliases of the owners, and the non-persisted
   `cpuBudgetMs` and hook `timeout` adopt the positive owner. `responseTimeMs`
   stays a finite float (it is stored unrounded from `Number(nanos)/1e6`), not
   retyped to int. **Needs your eye:** `Number → Finite` on `cost`, `costUsd`,
   `responseTimeMs` and `utilization` tightens decode on persisted usage,
   script-delivery and context rows; every producer is already finite
   (`turnCost`, `toFixed`), so no real row is rejected, but it is
   format-affecting and is its own commit so it can be dropped.

## Checked and declined

- **Merge the `shared/schemas` micro-files into one `primitives.ts`**
  (`lineChanges.ts`, `fileFields.ts`, `toolDependencyStatus.ts`,
  `opResults.ts`). Behaviorally safe but every managed symbol survives
  verbatim, so it deletes files, not components — a relocation that forces
  three intra-`schemas` import rewrites and flattens the documented layer
  annotations. Verified WASH; not landed.
- **A shared `timeoutMsField` core for the `min 1000 + Int + isBetween`
  shape** (`inputSchema.ts`, `bash.ts`, `SendToTerminalTool.ts`). The maximum
  genuinely diverges per tool (1 day, 600000, 900000) and the default's
  presence diverges; only the `min=1000` structure is shared. Adding a
  parameterized helper is element-positive and model-visible — needs owner
  approval, not a deletion.
- **A shared `'Workspace-relative or absolute'` path-field fragment**
  (six tool path fields). Each description carries a distinct verb, and the
  harness file tools use raw `Schema.String.annotate` while app tools use
  `describedString`; unifying would newly reject empty paths and adds an
  element. Declined as a shallow win.
- **The `command` vs `action` discriminator-name split** across command-union
  tools. A per-tool model-facing wire string with no shared owner; renaming is
  a format change with no element deletion. Consistency note only.
- **The cross-package int-primitive duplicate** (`llm/src/protocol.ts` vs
  `nonNegativeInt.ts`). Consolidating only via re-export keeps both names and
  couples harness's base vocabulary to the lower llm layer for a two-line
  saving. Declined.
