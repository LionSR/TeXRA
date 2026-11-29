# Natives: what the 2026-11-29 sweep left open

Date: 2026-11-29
Status: proposed

Origin: the scheduled Sunday sweep for hand-written code and dependencies
that a Node builtin at the engine floor (`^22.22.2 || >=24.15.0`) or Effect
4.1.7 already covers.

## Dependencies

Landed in the PR that adds this note: `diff-match-patch` and its types
(no importer since #15229), `picocolors` (the CLI colors with `node:util`
`styleText`), `http-status-codes` out of the app (two constants), and the
root `yaml` devDependency (no importer).

### Open: needs a decision

- **`http-status-codes` in the harness.** Its one use is `reasonPhrase`
  (`packages/harness/src/shared/schemas/errors.ts`), which words a model
  failure's status for `modelFailureMessage` and the transcript row
  (`packages/harness/src/shared/transcript/projectTranscriptRow.ts`). Both
  are in the browser closure of `@texra-ai/worldline/schemas` and
  `/transcript`, so `node:http` `STATUS_CODES` is out, and its phrases
  differ from the package's anyway (413 reads `Payload Too Large` there,
  `Request Entity Too Large` here). The dependency goes only if llm's
  verdict records the vendor reply's own status text beside `status`
  (`ModelErrorFieldsSchema`), which is a stored-field addition and changes
  the words a failure shows; the reader would print what the vendor sent.

### Checked and kept

- `pathe`: `pathBasics.ts` is in the browser closure; `node:path` is not.
  `pathCore.ts`'s `normalize` could move to `node:path` but the dependency
  would stay.
- `lru-cache`: the UI and TUI sites read synchronously and the markdown
  cache is bounded by size; Node has no LRU, and a `Map` version is the
  hand-written copy (declined for Effect `Cache` on 2026-11-20).
- `ipaddr.js`: `node:net` `BlockList` is a deny list; the fetch tool's
  check denies everything but `unicast` and needs the total classification.
- `is-wsl`: Node has no WSL test; the package's container exclusion
  (`/.dockerenv`, `/run/.containerenv`, the cgroup) is the behavior.
- `write-file-atomic`: Node has no atomic replace that keeps the target's
  mode and owner and follows a symlinked target.
- `mime-types`, `image-size`, `yaml`, `ignore`, `turndown`, `postal-mime`,
  `diff`: no builtin covers them.
- `safe-stable-stringify`: `JSON.stringify` does not sort keys, and
  `idHash.ts` hashes the output.
- `glob`: `fs.glob` lacks `hasMagic`, `magicalBraces` and
  `windowsPathsNoEscape` (2026-11-15 note); unchanged.
- `which`: Node has no `PATH` lookup.
- `undici`: Node's bundled one rejects this package's dispatchers, and the
  proxy policy needs `EnvHttpProxyAgent`; the root devDependency serves
  `packages/texra/test/controllers/texraProcessLayer.vitest.ts`.
- `ws`: Node's global `WebSocket` gives no failed handshake's status,
  `ping` or `terminate` (2026-11-20 note).
- `semver` (CLI bundle script): `minVersion` of the engines range, which
  Effect's `SemVer` lacks (2026-11-15 note).
- `@anthropic-ai/claude-agent-sdk`, `@openai/codex-sdk`: the Codex and
  Claude Code plugins still exist (#15230 closed without merging); removing
  them is a feature decision.

## Effect in the harness and llm

A read of `packages/harness/src` and `packages/llm/src` against Effect 4.1.7,
skipping what the 2026-11-20 to 2026-11-28 notes landed, left open or
declined. Neither package has a manual retry or poll loop, a `setTimeout`, a
`Promise.race`, a hand-written queue or broadcast, or a map of in-flight
work that a `Cache`, `RcMap` or `FiberMap` would replace: every wait is a
`Schedule`, `Effect.timeout*` or `Effect.sleep` read from the rows, and the
caches are `Cache`, `Effect.cached` and `Effect.cachedWithTTL`. These
landed in the PR that adds this note:

- `SkillNameSchema` takes `Schema.isNonEmpty`, `isMaxLength` and
  `isPattern` for three hand-written filters, with the same messages in the
  same order.
- `deleteRuns` (`packages/harness/src/effect/sessionReads.ts`) and
  `readPrograms` (`packages/harness/src/common/plugins/pluginPrograms.ts`)
  split their per-item outcomes with `Effect.partition`, in place of
  `Effect.forEach` over `Result` values and `Array.separate`. The order,
  the concurrency and the defects that pass through are the same.

### Checked and declined

- **The services read with `Effect.serviceOption` as `Context.Reference`s.**
  None of them has a default value: "absent" means the service is not
  there, and the other readers require it.
  - `RunCall` (`toolGuard.ts`): a `Reference` whose default was null until
    #14890 made it a required service ("a tool call is always a run's
    call"). Going back would make every `RunCall` read nullable. The one
    optional read is `CallRequests`, which is public and can run outside a
    call; absence there means no hook answer.
  - `AppNamespace` (`envFlags.ts`; public on `./node`): the stores and the
    session layer require it, and the harness names no product to default
    to. Its absence in `inheritedEnv` means there is no app variable to
    withhold.
  - `ValidationModel` (`routeDecision.ts`, `binding.ts`; public on
    `./host`): absent, a new run takes no canned model, and a run recorded
    on the validation route fails with "this build does not carry" it. A
    default `bind` has nothing to return.
  - `ModelFetch` (`longRunningModelTransport.ts`): its fallback is built
    from the run's project, so it cannot be a constant default; its doc
    comment says so.
  - In the app, `InlineComments` fails loudly when absent, and the Lean
    availability probe reads `LeanLanguageServices` without bringing up the
    layer its tools require.

- **`Effect.timed` for the `startedAt`/elapsed pairs** (`bash.ts` twice,
  `runHook` in `pluginHooks.ts`). It reads the monotonic clock in
  nanoseconds where the sites read wall-clock milliseconds, so the stored
  `wallTimeMs` turns fractional, and each site saves one line.
- **`safeParseJson` onto `Schema.fromJsonString(Schema.Unknown)`.** The
  hook protocol shows `JSON.parse`'s message to the hook's author
  (`its output is not valid JSON (…)`); a `SchemaError` reads differently.
  `safeParseYaml` stays with the `yaml` dependency, since
  `effect/encoding` `Yaml` parses only and the package is still needed.
- **`readJsonFile` (`pluginManifest.ts`) onto `Schema.fromJsonString`.**
  Its two failures say different things (`is not valid JSON`,
  `does not match the expected shape`), which one decode would merge.
- **`Effect.partition` for `pluginAgentsOf` and `readInstalledPluginLoad`.**
  The first logs each failure and each dropped tool in listed order, which
  a partition would split into two runs; the second judges both outcomes
  against the record they came from.
- **`Effect.timeoutOrElse` with an `orElse` that only fails** (about half
  of its fourteen sites). Effect 4 has no `timeoutFail`.
- **`Schema.String.check(Schema.isMinLength(1))` as `Schema.NonEmptyString`
  and the like.** The same length at each site.
- **`Date.parse` in `planUsage.ts` and `retryAfterMsOf` (`errors.ts`) as
  `DateTime`.** `DateTime.make` parses a string with the same `Date`
  parser, and `retryAfterMsOf` is a pure function with no `Clock`.
