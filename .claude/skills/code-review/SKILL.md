---
name: code-review
description: TeXRA-aware code review. Use for /review, a PR or branch audit before merge, or any question about what to flag in a change to this repo. Catches platform-coupling, Effect Schema, run-loop, factory, modern-TypeScript, and webview-render rules that generic passes miss.
---

# TeXRA Code Review

AGENTS.md and the nested AGENTS.md files encode many narrow conventions that a generic review misses; this skill turns them into a targeted check list.

## When to use this skill

- The user runs `/review`, asks for a code review, or asks "what would you flag?"
- A PR or branch needs an audit before merge.
- Reviewing changes that touch `packages/harness/src/agent/`, `packages/harness/src/tools/`, `packages/harness/src/platform/`, `packages/harness/src/model/`, or any webview frontend.

## Workflow

1. **Read [references/review-checklist.md](references/review-checklist.md).** Pick the categories that match the diff — don't grind through all of them.
2. **Identify the change surface.** Run `git diff` (or `git diff origin/main...HEAD`) and group changed files by zone: VS Code-free zones (root `AGENTS.md`) vs. the VS Code-allowed extension files (`extension.ts`, `commands/`, `frontend/`, `common/`, and the view providers in `progressView/` and `settingsView/`).
3. **Check the event-channel rule** (`packages/harness/AGENTS.md` "Event channels and cards"). A diff that adds an event or a subscriber is judged against that section.
4. **Flag silent degradation.** A fallback that masks a failure is a defect unless it is loud (warn with the cause, and surface it). Grep the diff for `catch {`, `catch (_`, `.catch(() =>`, a `catchDecoding` default on persisted data, `??`/`||` over a failed read, and `default: return` in an event switch. Taxonomy and the accepted best-effort exceptions: checklist §15.
5. **Verify, don't speculate.** Open every file before flagging. If you can't verify, mark it as a question, not a finding. One pass over the diff is enough: run a check only to answer a specific question, and don't re-run one that passed. Problems outside the diff go under Notes; don't fix them.
6. **Order by severity.** Correctness/security → platform-decoupling → API-contract → maintainability. Cite `path:line` for every finding.
7. **Skip the noise.** Don't comment on whitespace, missing JSDoc on private helpers, or anything AGENTS.md says not to comment on.

## Output format

Write calm, declarative prose: state the issue, cite `path:line`, propose the fix. No emoji, except that a genuine Blocker (security, platform coupling, build break) may carry one 🔴 on its line. No ALL-CAPS severity words.

```
## Findings

### Issues to address before merge
- `path/file.ts:42` — <one-line summary>. <why / fix>.

### Suggestions
- ...

### Notes
- ...

## Verified
- <what you actually opened, e.g. "Read packages/harness/src/tools/foo.ts:1-120; confirmed no `vscode` import">
```

Omit empty sections — don't write "(none)". If the diff is clean, say so in one sentence above `## Verified`. The `Verified` section is mandatory. Prefer 3 grounded findings over 10 generic ones.
