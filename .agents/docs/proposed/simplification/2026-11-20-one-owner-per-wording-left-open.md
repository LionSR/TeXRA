# One owner per wording: open items

Date: 2026-11-20
Status: proposed
Origin: the scheduled audit for duplicated logic and hand-written versions
of what the language, Node or an existing helper already provides, on its
2026-11-20 run. This note keeps only what that run left open; the rest of
its text is in git history.

## Open

1. **Loose JSON fields are read twice in llm.**
   `packages/llm/src/api/failureReply.ts` (`stringField`, `numberField`)
   and `packages/llm/src/providers/planUsage.ts` (its own `stringField` and
   `looseFiniteNumber`) each read string and number fields from untyped
   replies, with different trimming and numeric-string rules. One module
   would have to keep both strictness rules.

## Checked and left

- **`toErrorMessage` for the hand-written `instanceof Error` line in
  `packages/harness/src/agent/runtime/historyQuery/childSource.ts`**: that
  line is the child process's script source, which imports nothing.
- **`Settings.defaultOf` for the app sites that decode `undefined`**: two
  of them are in the settings webview, which cannot import the plugins
  entry.
- **`Equal.equals` for `stableStringify(a) === stableStringify(b)`**: the
  two differ on `undefined` keys, and `Equal` caches hashes on objects a
  run later mutates.
