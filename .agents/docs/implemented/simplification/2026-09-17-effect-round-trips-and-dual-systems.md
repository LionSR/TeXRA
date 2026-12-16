# Effect round trips and dual systems: what the campaign left, and what not to re-mine

Date: 2026-09-17
Status: implemented. The clean-up this ledger planned ([#12681](https://github.com/LionSR/TeXRA/pull/12681))
ran as six waves and closed on 2026-09-19 at `aa79915095`, after 121 PRs
(#12693 to #12836). Every lane it named landed, was refuted, or was later
overtaken by the package split. This note keeps the two things a reader still
needs: the invariants the campaign established, and the candidates it refused.

Owner direction it served, still standing: no dual systems under Effect.
Convert the Promise twin and delete it; do not keep a wrapper beside it.

## What holds today

The invariants the campaign established are lint rules now, listed in root
`AGENTS.md` under "The harness boundary is frozen, not open": no
`Effect.run*` outside the host entries, `new AbortController()` only in its
one permanent resident, and no Promise call chains in the core. There is no
Promise filesystem: code reads Effect's `FileSystem` and the rooted views.

The questions the surveys raised were ruled and live in the
[rulings ledger](../architecture/2026-08-01-architecture-rulings-ledger.md),
under "Eight rulings from the 2026-09-17 round-trip and dual-system survey"
and the 2026-09-19 entries after it.

## Refuted or declined at implementation

- **`createDesktopPtyHost` as an Effect**
  (`packages/desktop/src/main/desktopPtyHost.ts`, #12813): built, measured,
  reverted. Two of its catch sites are irreducibly synchronous
  (`handle.resize` after process exit, `handle.dispose` over `child.kill()`),
  so an Effect form needs `Effect.runSync` in a module that holds no runtime,
  which lint refuses outside the host entries. Measured cost: +21 LoC for one lift
  removed. The node-pty dynamic import is already a foreign edge wrapped once.
  Re-file once the host is handed a process runtime.

## Refuted candidates (do not re-mine)

Round trips: `executeCommand` as one lifted lane (a program reached from
dozens of files, not a lane with one foreign edge; it is an `Effect.fn` in
`packages/harness/src/utils/system/execUtils.ts`); the `packages/llm`
interruption double wraps (deliberate); Ink `waitUntilExit` and
`vscode.commands.executeCommand` (foreign edges, each wrapped once).

Dual systems: the two host-request routers
(`packages/desktop/src/main/desktopHostRequests.ts`,
`packages/extension/src/progressView/extensionHostRequests.ts`: one union,
two hosts, a settled layout); the child run's `AbortController` (the SDK
strategies need a real signal); the docs-action channels; the
`openExternal` declarations; the `*_SETTING` descriptors; the three
workspace-file write vocabularies; the approval-policy host mirrors; the
trace domain escape hatch (only the `missingOutputs` double emit was real);
launch failure through three channels (ruled); refusal as failure versus
throw; failure classification markers; `ModelError` class-name sniffing (the
residue is precedence, not a dual); retry-policy synonyms (see
[effect facility adoption](./2026-09-20-effect-facility-adoption.md) for the
jitter helper); the onboarding and bypass copy; two subscription catalogs
(the browser-safe contract forbids merging; a third copy of display names is
the residue); availability versus usage route (the real item was a GLM
display bug); zero-cost route price override; `BoundModel` mirrors (only
`contextWindow` is derivable); `stream_id` at the usage boundary (ruled
permanent in the ledger); the trace-viewer dual load; the double-ledgered run
boundary; the double `shared -> agent` gate.
