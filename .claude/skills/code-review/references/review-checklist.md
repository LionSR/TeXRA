# TeXRA review checklist

What generic review misses here, with greps. The rules are in `AGENTS.md` and
the nested guides; this file is where to look. Lint already checks import zones,
`Effect.run*`, `new AbortController()`, `new Promise`, `.then(` and `!`. For a
diff under `packages/cli/`, also load the **texra-cli** skill.

## 1. Platform decoupling

- `vscode.workspace.getConfiguration`, `workspace.fs`, `secrets` or
  `window.show*Message` outside the extension's host files. Configuration is the
  `ConfigProvider` on the caller's `WorkspaceRoots`, files are the rooted
  `WorkspaceFs` / `StorageFs`, secrets are the `Secrets` service.
- `process.env`, `os.homedir()`, raw `fs/promises` or `child_process.exec` in
  agnostic code. Processes run through `executeCommand`
  (`@utils/system/execUtils`).
- `processLayer()` imported outside a composition root.
- A new `@agent/*` import in `packages/harness/src/shared/`.

## 2. Schemas

- A tool input with `Schema.optional(S)` instead of
  `Schema.optional(Schema.NullOr(S))`, or a use site testing `=== undefined`.
- A required tool parameter with an obvious default, or a description that no
  longer matches the dispatch table.
- `catchDecoding` on persisted data (§15); `decodeUnknownSync` inside a `try`.
- A decode-only transform on a persisted or wire shape.
- A new `Data.TaggedError`, a `zod` import, or `Schema.declare` with no reason.

## 3. Run loop

- A second copy of the conversation instead of the `RunState` an append returns.
- A side effect before its row. The order is in `packages/harness/AGENTS.md`
  "Run loop architecture".
- A retry outside `ModelInvoker.invoke` and `callModel`, or a provider SDK retry
  turned back on.
- A root run started without `session.start`.
- A log payload built by string interpolation instead of `data`.

## 4. Settings and files

- A setting read by key instead of its row, or a write a settings UI can reach
  that skips `applyStateSettingUpdate`.
- `path.join(root, input)` on input a model or user controls. The rooted view
  refuses an escape; workspace contents are untrusted.
- A shell command built from strings instead of an argument array.

## 5. Webviews

- `Date.now()`, synthetic ids or dedup in a render function.
- A component that mutates shared state instead of dispatching a request event.
- A shared module path missing from `localResourceRoots` (a 401 at runtime).
- One action offered from two places.

## 6. Errors, names, leftovers

- `vscode.window.showErrorMessage` instead of `showLoggedErrorMessage`; hand
  narrowing instead of `toErrorMessage` / `ensureError`.
- A listener or watcher that outlives its webview; mutable state read again
  after an `await`.
- A `switch` over a provider union with no `satisfies never`.
- Coined words, issue numbers or document citations in a comment, or a comment
  that is false.
- A legacy reader, alias or migration ("Compatibility and format retirement").

## 13. Abstraction cost

For any PR that adds a port, facade or strategy, or is titled `refactor:`,
`simplify:`, `consolidate`, `dedupe` or `extract`:

- **Build implies delete, in the same PR.**
- **No next stage of a migration** while the last stage's deletion is open.
- **A reduction that grows the code needs a reason**: it deletes an old path,
  serves two or more callers, or buys type safety the rules require. The body
  states the net line count.
- **No single-caller extraction.** Grep the count.

## 14. Fewer elements

Correctness and security fixes are not exempt.

- **R1.** A shim or dual write merges only if the PR that deletes it is already
  open and cited.
- **R5.** No reformatting of files the PR does not functionally touch, and no
  file split without element accounting.
- **R6.** The body reports files, exports and declarations added and deleted.
- **R7.** A new test file only where the module has no suite, or for one named
  scenario that crosses modules.
- **R8.** A PR that deletes or re-routes an emit path or export states the
  grepped consumer count for each. A missed live consumer breaks `main`
  silently.
- A PR of these kinds missing the `## Net elements (R6)` or
  `## Consumer counts (R8)` section is rejected.

## 15. Fallbacks

Apply whenever a diff adds a `catch`, a `catchDecoding`, a `resolve*` /
`derive*` / `infer*` / `fallback*` function, or a `??` / `||` chain over data
sources. It overrides §2 on persisted data. The places allowed to catch are the
"Catch budget" in the
[rulings ledger](../../../../.agents/docs/implemented/architecture/2026-08-01-architecture-rulings-ledger.md).

**Legitimate.** L1 a boundary guard (host entry, listener isolation, process
exit). L2 cleanup. L3 a best-effort side write with a comment saying why failure
is safe. L4 a provider or IO boundary with one classifier. L5 one owner of a
precedence.

**Masking.** M1 catch and continue in core logic. M2 a silent swallow. M3 a
silent default on persisted or parsed data. M4 a chain with no owner. M5 a
resolver that derives a decided fact again. M6 a guard around code that cannot
throw.

Blockers:

- `catch {}` or `.catch(() => {})` with no best-effort comment.
- A decoding default on persisted or user-written data. Absent data may default;
  malformed data must fail with its cause.
- A defaulted read that feeds a later whole-file write.
- A defaulted read that does not separate `meansAbsent` from every other failure.
- A resume or persisted-state read failure logged below `warn`.

Also flag a chain over more than two sources with no single owner, and a
fire-and-forget write with no one place that logs its rejection.

Fixes, best first: make the invalid state unrepresentable; decode once at entry;
decide once and carry the fact; delete the guard and let an L1 or L4 boundary
catch it; warn and surface.
