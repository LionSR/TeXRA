# Architecture governance, second round

The base is `2b4275ac24`, the merge of [the first round](2026-11-29-governance-progress.md).

## Published SDK entry points

On the base commit, the LLM artifact validator and pnpm both accepted a
package that advertised one JavaScript filename and shipped another.
Importing that subpath from the installed tarball failed with
`ERR_MODULE_NOT_FOUND`. Both SDK bundlers now read the source and published
target for each manifest subpath. The API report reads the same sources,
and the validator checks that every advertised JavaScript file exists in
the package's build output. The missing-file fixture exercises the validator
alongside the existing declaration-closure regression.

On identical sources, the old and new bundler inputs produced the same 22
Worldline and 20 LLM output files, byte for byte. The comparison included
split chunks, built-in tools and WebAssembly.

## Model provider catalog

Each provider that accepts an API key now declares its key patterns, and
each backend declares its wire protocol. The LLM package derives the
exported protocol map and the redaction pattern from those rows.
Comparing the old and new catalogs
covered all ten backend mappings, key-provider order, endpoint choices
and the exact combined regular expression. Persisted provider IDs and
the SDK's public protocol map retain their existing values.

## CLI configuration on a terminal

With both streams attached to a terminal, `texra config --no-input`
previously opened the configuration editor and waited for a keystroke.
Bare `config` now runs `config show` when the caller supplies `--no-input`,
`--print` or `--output-format`. An explicit `config edit` with one of those
flags exits with a usage error. The command builder reads the explicit
flags before it applies defaults, so a configured output format alone
still permits an interactive editor.

The [CLI task pool](../../.agents/docs/proposed/simplification/2026-11-28-evening-design-left-open.md#cli-runtime)
records the separate question of how to handle a real TTY under CI or
`TERM=dumb` when the caller supplies no scripting flags.

## Replacing a session port

While an old sidebar's close callback was waiting, two replacements could
both complete. One RPC server then remained live without a current handle.
The bridge now keeps the port ID until its close finishes. A different
port can still open while the sidebar closes. The
[ownership ruling](../../.agents/docs/implemented/architecture/2026-08-01-architecture-rulings-ledger.md#replacing-an-attached-session-port-2026-11-29)
also covers an attachment interrupted before the host receives its handle.

An independent scheduler probe found a port with no remaining owner on 16
of 199 base-commit shutdown schedules. All 199 passed after the fix. A
second probe drove the VS Code provider with simulated views. Immediate
cancellation, cancellation during teardown and disposal during teardown
each ran at 199 scheduler offsets. In all 597 cases the replacement kept
its port and the discarded view released its listener.

## Desktop project-switch fixture

The project-switch test measured a three-group grid when run alone. Its
background command then opened the first terminal in that project, which
created a fourth group. Earlier tests in the same serial suite had already
opened a terminal, hiding this dependency. The fixture now opens a terminal
before measuring the original grid. It still checks that the project keeps
that grid and the same unsaved editor across the switch.

## Dependency cycles

Resolving static runtime imports and re-exports across 1,177 tracked files
under the seven packages' source directories found one cyclic component
on the base commit. It contains the seven agent modules and eight edges
described in the [resume ownership decision](2026-11-29-governance-progress.md#resume-ownership).
The scan excludes type-only imports, dynamic imports and stylesheets.

## Verification

The full Vitest run passed all 225 files, with 588 tests passing and one
skipped. The CLI runtime validator passed, including both config PTY
regressions. The packed Worldline and LLM SDKs installed in an external
consumer that type-checked their declarations and ran all 14 examples.
VS Code 1.125.0 on Linux passed its real extension-host suite, including
opening the sidebar and editor view and starting a task through the service.
Real Electron journeys on Linux covered multi-window tool approval, restart,
conversation deletion and switching projects with an unsaved editor.

The static gate passed with ratchets measured against `2b4275ac24`, public
API reports matching, workspace typechecking complete and all eight Effect
diagnostics projects clean. The final change to VS Code listener cleanup
also passed a separate Effect diagnostics run across the root project's
822 files.
