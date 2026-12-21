# Test suite guidelines

Folder-scoped addition to the root [AGENTS.md](../../AGENTS.md).

## Testing discipline

This project breaks internal interfaces often and on purpose, so a test pinned
to a boundary about to churn is merge friction. The default for a PR is **zero
new tests**; a test earns its place by protecting a consequential current
contract, a difficult invariant or a reproduced defect.

1. **Never write unit tests after the code.** A test fitted to existing code
   asserts what it does, not what it should do. Keeping an existing test is not
   writing one: when a cleanup deletes a suite, a live helper keeps its last
   direct test that protects a real contract.
2. **E2E is the default.** Drive the real app (the Playwright suite in
   `packages/desktop/tests/e2e/`, or the real `texra` binary) through the
   user-visible path, ending in an artifact a reviewer can re-run and inspect,
   written under `packages/desktop/tests/e2e/test-results/` (gitignored).
   Screenshot baselines: `packages/desktop/tests/e2e/README.md`.
3. **An isolated test starts from a written list of failure modes**, before the
   implementation, in the PR body or at the top of the suite: bad input,
   malformed persisted data, ordering and cancellation races, partial writes,
   provider errors, boundary sizes. Each test encodes one entry.

So a behavior-preserving refactor adds none; a bug fix gets at most one
regression test, written to fail first, at the narrowest boundary that shows the
defect (E2E when reachable through the app); a feature gets E2E coverage of its
user-visible path, plus isolated tests only under rule 3 at a durable boundary
(wire contract, schema, parser). Delete tests that would not catch a real bug:
mock echoes, call-count pins, snapshots of copy, "renders without crashing",
re-asserted schema defaults. When code or a format is retired, delete its tests
and fixtures.

## Test tiers

`vitest.config.mjs` computes a suite's project from its source; there is no list
to opt into.

- **`pure`**: reaches no host and no DOM.
- **`kernel`**: runs over a host, in a module registry shared between the files a
  worker runs. A suite states what it runs over as layers its blocks build with
  `@effect/vitest`'s `layer(...)` (`support/testKernel.ts`: `FakeHost.layer`,
  `SessionGraph.layer`, `TestSession.layer`) and reads its host as a service. A
  host runs the harness alone unless it names TeXRA (`support/texraApp.ts`).
- **`isolated`**: its own registry and worker, several times the cost. A suite
  lands here by calling `vi.mock`, `vi.doMock` or `vi.resetModules`, or by
  bringing its own DOM, itself or through a helper.

So test the module directly, provide dependencies as values or layers, and do
not mock repository modules. A module under test that reaches for an ambient
host or workspace root is a production defect: make it take its host as a layer
or a value. Process-wide state a suite sets is restored after it; `Nightly`
shuffles the file order to find leaks (`--sequence.seed=<n>` replays a run).

`test:changed` follows the import graph, so a changed resource, image or test
support file selects nothing. Those need `npm test`.

Two suites run against real providers, spend money and are never part of
`npm test`: `npm run test:live` (one suite per HTTP route in `packages/llm`; CI
runs it on the `live-llm` label; cassettes: `packages/llm/README.md`) and
`packages/cli/scripts/validate-journeys.mjs` (the real `texra run`, by hand
only).

## Writing tests that earn a place

- **Test the real implementation.** Run the production code against a temp
  directory, a real git repo, a real SQLite file, a real child process. Fake
  only at an edge: the provider's HTTP endpoint, or a host port through its
  shared fake. Never patch `globalThis`. Stub a service with `Layer.mock`, so an
  unexpected call throws.
- **Do not duplicate logic into tests.** Write the expected output as a literal,
  or check a property the code has to satisfy.
- **Synchronize on published signals, never wall-clock**: a `Deferred`, a session
  status, a trace event, a file appearing, a Playwright web-first assertion. A
  real sleep is acceptable only where wall-clock time is the thing under test;
  an Effect program's delays run on the test clock.
- **E2E hygiene.** Drive the app through user-visible roles, labels and text,
  with isolated, deterministic data per test. Register an event or network wait
  before the action that triggers it. Retry readiness checks, never
  state-changing actions. Assert exact outcomes and identities. Never use
  `waitForTimeout`.
- **Extend the module's existing suite.** Add one only when the module has none
  (one suite per module, in its package's `test/` when it tests one package,
  otherwise path-mirrored under `src/test-kernel/`) or for one named
  cross-module scenario, stated in the PR body. Collapse four or more
  structurally identical cases into `test.each`.
- Do not test what the typecheck or a schema already guarantees, speculative
  abstractions, trivial plumbing or implementation details.

## Test fixtures and fakes

- **Fixture rule of three.** The same setup block three times in one file becomes
  a file-local helper. Setup shared across suites goes to
  `src/test-kernel/support/`, which runs no Effect at module scope.
- **No `!`, no unexplained `as`.** Decode a fixture id or stored row with its
  schema, and narrow a lookup that may miss with Vitest `assert`. A partial test
  double keeps its `as` with a `// cast:` reason.
- **One fake per port.** Use the shared fakes in `src/test-kernel/support/`. A
  local fake for a port that has one needs a one-line comment naming the
  capability the shared fake lacks.
- **Effect-based tests use `@effect/vitest`.** The body is `it.effect` with
  `Effect.gen`, or `it.live` when it depends on real time, since `it.effect`'s
  clock starts at 0; `Effect.runPromise` stays in hooks and non-test helpers.
  Assert a rejection through `Effect.flip` or `Effect.exit`. Clean up with
  `Effect.addFinalizer` or `Effect.acquireRelease`, never `try/finally` around
  `yield*`: the generator's `finally` does not run after a failed yield.
- New suites use Vitest `expect`. Convert an existing `node:assert` suite only in
  a dedicated mechanical PR, with the strict mapping (`deepEqual` to
  `toStrictEqual`).
