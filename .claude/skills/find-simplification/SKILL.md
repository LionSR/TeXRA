---
name: find-simplification
description: Find and make non-obvious simplifications in the TeXRA repo, with evidence for each. Use for dead exports, duplicated lifecycle machinery, compatibility readers, speculative generality, layers that only forward, or hand-written code that Effect, SQLite, Node or an existing dependency already covers.
---

# Finding TeXRA simplifications

What to aim for is in `AGENTS.md` ("Design guardrails", "Compatibility and format retirement", "Testing discipline") and in §13 to §15 of the [review checklist](../code-review/references/review-checklist.md). This skill is how to find candidates and prove them. A few proven ones beat many guesses. A scheduled run follows [scheduled-audits.md](references/scheduled-audits.md) first.

## Before proposing

- Search `.agents/docs/refuted-candidates.md` for the symbols you would change: it lists refactors already refused, and the rulings ledger in `.agents/docs/implemented/` lists closed questions. Beat the recorded reason or drop the idea. Notes under `proposed/` are not decisions.
- Open PRs may already make the change.
- Leave these boundaries alone unless the evidence beats their reason: the harness SDK surface, the one run loop over the run history, the three hosts and their composition roots, and the two browser-safe entries.

## Where to look

Start with the largest production files, not with unused-export lists: most of the cost is duplicated lifecycle and defensive code. Go past the first good find.

- **One fact, two owners.** The same value derived again at several call sites, or several flags, promises and disposers that all say whether one thing is alive.
- **Checks on trusted data.** For each copy, freeze, validator or fallback, name where the value came from. Between typed code in one process it is a candidate; at user input, files, databases and the network it stays.
- **A rule decided once per host** that the app or harness could own.
- **Something with one user:** a registry with one entry, a factory called once, an option nobody sets, a test-only export.

With subagents, give each a cross-cutting question or a domain, and ask for evidence. Divide work by whole edit, not by file: an edit that spans two agents' files lands half done.

## Prove it

Count the consumers of every symbol, by name and as a string: command ids, setting keys, event names, wire strings and mock paths do not show up as imports.

- Production: `packages/*/src`, `packages/extension/resources/`, `supabase/functions/`, `package.json` contributions, and the scripts that CI and releases run.
- Not production: tests, docs, comments.

Read both bodies in full before merging two functions that look alike. Drop a candidate when a production caller needs it, when removing it is a product decision, when the code only moves, or when equal behavior is a guess. Verify against a fixed commit in your own worktree: other sessions move the main checkout.

## Make it or record it

Make a proven change that fits a reviewable diff, and delete the old path, its tests, fixtures, comments and docs in the same PR. Batch small related ones. Record the rest, and only when it needs a decision or is too large:

- a design change as a dated note in `.agents/docs/proposed/simplification/`;
- a bounded deletion as a `tech-debt` issue with `path:line` evidence and consumer counts, after searching the open and closed ones.

Report what was removed, what was refused and why, and what was not looked at.
