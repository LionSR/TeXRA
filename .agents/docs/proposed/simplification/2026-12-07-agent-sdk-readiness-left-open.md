# Agent SDK readiness: the 2026-12-07 run (thirteenth), a verified negative

Date: 2026-12-07
Status: proposed (no code change; nothing survived verification, so no PR was
opened — per the scheduled-audit rule "when nothing survives verification, say
so in two lines and open nothing". This note records the fresh scan and one new
false-positive trap so a fourteenth run does not re-chase it.)

Origin: the scheduled review of the harness for Agent SDK readiness — the agent
core (`agent/runtime` with `loop/`, `run/`, `modelAccess/`, `delegation/`), the
model handler (`ModelInvoker`, `modelAccess/ModelAccess`, `run/modelCall`,
`ModelRetryGate`, `helperModel`), the logger (`logger/`, `agent/trace/`) and the
public SDK surface (the `@texra-ai/worldline` and `@texra-ai/llm` entry files) —
for wrapper layers, pass-through indirection, redundant interfaces,
single-caller forwarders, re-export shims, dead declarations, dual
representations of one fact, and logical units that could run as independent
agents. Read against `main` at `ef400ae`, continuing the twelve prior
agent-SDK-readiness notes (2026-11-20 … 2026-12-04).

`main` moved heavily since the twelfth run's baseline (`33b4198` → `ef400ae`,
~70 files / ±1200 lines in the target areas), from #15408 (tool-call dispatch),
#15409 (run lifetime and the app session surface), the Effect 4.2.1 bump
(#15407) and the provider-SDK bump (#15405). That churn is where residue would
land, so this run re-ran the full scan rather than trusting the prior notes.

## Headline

The structural SDK surface stays well-aligned, for the thirteenth run running,
and the mechanical residue is empty this time.

- **Structural (fresh read, not a trust of prior notes).** `ModelInvoker.ts`
  (the one service that touches the llm `Model`, churned by #15409) and
  `loop/toolUseDispatch.ts` (the tool-call dispatch reworked by #15408) are deep
  modules: one public entry over substantial real machinery (retry/attempt rows,
  rebind, failure recording; concurrency windows, barriers, script replay,
  divergence detection, the upload cache), every fact a row the run state reads,
  no wrapper, pass-through, re-export shim or dual representation of one fact.
- **Dead internal exports — zero.** A mechanical scan over every exported
  `const`/`function`/`class`/`interface`/`enum`/`type` declaration in
  `packages/harness/src/{agent,logger,effect}` and `packages/llm/src`,
  cross-checked repo-wide by identifier, found no declaration referenced only
  inside its own file.
- **Public free names — zero removable.** The design doc's recurring per-name
  re-check (last full run 2026-12-03, #15355) over every public entry
  (`index`, `host`, `schemas`, `transcript`, `builtins`, `node`, and the two
  `@texra-ai/llm` entries) found no name that both has no importer outside its
  package `src/` and is named by no other public export. Three names looked free
  to a report-only scan; all three are load-bearing — see the trap below.

## The trap: report-only "free" names that the forgotten-exports gate keeps

Three names in `@texra-ai/llm` have no external importer and appear in their
package's api-report **only on their own declaration line**, so a report-only
free-name scan flags them. They are all load-bearing; a fourteenth run should
not re-chase them:

- **`BillingRoute`** (root `@texra-ai/llm`, decl `packages/llm/src/errors.ts:89`,
  `PlanRoute | 'api-key'`). Named by `Binding.billing` on the `@texra-ai/llm/node`
  surface, and its sibling `PlanRoute` has real external harness consumers
  (`modelSettings.ts`, `planQuotas.ts`). Keep on root beside `PlanRoute`.
- **`ChatgptSession`** and **`XaiSession`** (`@texra-ai/llm/node`, re-exported at
  `node.ts:218-219`, decls in `oauth/{chatgpt,xai}/*Provider.ts`). The only
  `ChatgptSession` importers are tests that reach it by its source path, and
  `XaiSession` has none; both appear in `llm.node.api.md` only on their own
  decl line, because `SubscriptionAccounts`'s rendered type **inlines** the
  session structure (`SubscriptionCoordinator<{ readonly accessToken: … }>`)
  rather than naming the alias.

**Why the report misleads, and what to trust.** api-extractor renders these
types structurally expanded in the `.md`, so the alias name never shows in
another member's rendered signature — but the emitted `.d.ts` references the
alias by name. The authoritative check is the llm build's
`packages/harness/scripts/forgotten-exports.mjs` (part of
`pnpm --filter @texra-ai/llm typecheck`): removing the two `node.ts` re-exports
this run, as an experiment, failed with
`1 forgotten exports: XaiSession … / ChatgptSession …; export each name from an
entry, or keep it off the public signatures`. The experiment was reverted;
working tree is clean. **Verify a candidate llm free name with
`forgotten-exports.mjs`, not the api-report alone.**

## Still open (owner-gated or out of theme), unchanged from 2026-12-04

- `JsonStore.open`/`set` fail with a hidden `JsonFileFailed` — kept off `./node`
  by a reasoned design comment; an owner's call.
- `SubscriptionSessionStatus` restates two fields of `SubscriptionSession` — a
  data-shapes / sign-in-surface change in `packages/llm`.
- `deleteStorageInventory`'s result names `failed` twice — waits for a caller
  that names the extracted type.
- Unify the opening message's media onto the stored-by-digest render path —
  `REAL_NET_GAIN` but couples two behavior changes with no behavior-preserving
  first step (full write-up in 2026-11-29-agent-sdk-readiness-left-open.md).

## Subagent boundaries

Unchanged from the twelve prior runs: a run is already the independent-agent
unit (`executeAgent` / `launchProcessChild`); delegation launches children
through `childLaunch.ts`; a plugin program is a run on a generated script; and
the top-level `task` tool starts an independent top-level run reusing the same
run-as-agent unit. No new split is proposed; a second orchestration layer beside
the run loop is the shape the design doc rules out ("no flow engine").

## Verified

- Read `main` at `ef400ae`. `pnpm --filter @texra-ai/worldline typecheck` clean
  (240 declarations). The llm free-name removal experiment was run and reverted;
  `git status` clean afterward.
- Not run: the full `npm test` crash replays, a live model, the desktop and VS
  Code e2e.
