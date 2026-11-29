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
