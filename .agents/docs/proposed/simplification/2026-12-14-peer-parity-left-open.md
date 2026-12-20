# Mechanisms Codex and opencode do not have: open items

Date: 2026-12-14
Status: proposed
Origin: a find-simplification run of 2026-12-14, measured against the
owner's rule of that day: no design more complex than opencode's or
Codex's. The rest of the storage plan landed or was refused
(`.agents/docs/refuted-candidates.json`); its text is in git history.

## Open

1. **`tools.offered.modules` only feeds a resumed step held to its
   record.** With no script replay, that step could offer the current
   modules, and the field
   (`packages/harness/src/shared/schemas/offeredTools.ts`) could go. A
   format change (`tools.offered` takes a row version).
