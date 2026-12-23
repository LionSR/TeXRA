# Test suite guidelines

Folder-scoped addition to the root [AGENTS.md](../../AGENTS.md).

## Testing discipline

This project breaks internal interfaces often and on purpose, so a test pinned to
one is merge friction. The default for a PR is **zero new tests**. A test earns its
place by protecting a current contract with consequences, a hard invariant or a
reproduced defect.

- **A refactor** adds none.
- **A bug fix** gets at most one, written to fail first, at the narrowest boundary
  that shows the defect. Use E2E when the app can reach it.
- **A feature** gets E2E coverage of its user-visible path: the Playwright suite in
  `packages/desktop/tests/e2e/`, or the real `texra` binary. It ends in an artifact a
  reviewer can open, under that suite's `test-results/` (gitignored). Screenshot
  baselines: `packages/desktop/tests/e2e/README.md`.
- **An isolated test**, only at a durable boundary (wire contract, schema, parser),
  starts from a list of failure modes written before the code: malformed persisted
  data, ordering and cancellation races, partial writes, provider errors, boundary
  sizes. Each test encodes one.
- **Never write unit tests after the code.** They assert what it does, not what it
  should do. When a cleanup deletes a suite, a live helper keeps its last direct test
  that protects a real contract.

Delete tests that would not catch a real bug: mock echoes, call counts, copy
snapshots, "renders without crashing", schema defaults asserted again. When code or
a format is retired, delete its tests and fixtures.

## Test tiers

`vitest.config.mjs` computes a suite's project from its source.

- **`pure`** reaches no host and no DOM.
- **`kernel`** runs over a host, in a module registry its worker's files share. A
  suite states what it runs over as layers (`support/testKernel.ts`:
  `FakeHost.layer`, `SessionGraph.layer`, `TestSession.layer`) and gets the harness
  alone unless it names TeXRA (`support/texraApp.ts`).
- **`isolated`** has its own registry and costs several times as much. `vi.mock`,
  `vi.doMock`, `vi.resetModules` or a DOM of its own puts a suite here.

So provide dependencies as values or layers, and do not mock repository modules. A
module that reaches for an ambient host or workspace root is a production defect.
Restore process-wide state after the suite: `Nightly` shuffles the file order
(`--sequence.seed=<n>` replays a run).

`test:changed` follows imports, so a changed resource, image or support file selects
nothing. Run `npm test` for those.

Two suites call real providers and spend money, and are never part of `npm test`:
`npm run test:live` (one suite per HTTP route in `packages/llm`; CI runs it on the
`live-llm` label) and `packages/cli/scripts/validate-journeys.mjs` (by hand only).

## Writing a test

- **Run the real code** against a temp directory, a git repo, a SQLite file, a child
  process. Fake only an edge: the provider's HTTP endpoint, or a host port through
  its shared fake in `src/test-kernel/support/`. A local fake for a port that has one
  says in a comment what the shared one lacks. Never patch `globalThis`. Stub a
  service with `Layer.mock`, so an unexpected call throws.
- **Wait on published signals, never the clock**: a `Deferred`, a status, a trace
  event, a file, a Playwright assertion. A real sleep is only for a test about time,
  and Playwright's `waitForTimeout` is never acceptable.
- **Extend the module's suite.** Add one only when it has none, or for one named
  scenario that crosses modules, stated in the PR body. Four cases of one shape
  become `test.each`; a setup block used three times becomes a helper. Shared setup
  in `support/` runs no Effect at module scope.
- **Effect tests use `@effect/vitest`**: `it.effect`, or `it.live` when real time
  matters, since `it.effect`'s clock starts at 0. Assert a failure through
  `Effect.flip` or `Effect.exit`. Clean up with `Effect.addFinalizer`, never
  `try/finally` around `yield*`: that `finally` does not run after a failed yield.
- **No `!` and no unexplained `as`.** Decode a fixture with its schema, narrow with
  Vitest `assert`, and give a partial double's `as` a `// cast:` reason.
