---
created: 2026-11-22
status: proposed
---

# A project's agent

A researcher works on a project for months; a TeXRA conversation lasts an afternoon,
and the next one knows only the notes the last one wrote. Every project should have
one long-running agent, built by deleting rather than adding. It is an ordinary root
run: no persona, prompt, tool list or new word in the harness.

Shortened on 2026-12-22. The first version, with the walkthrough and the essays it
answers, is at
`e7d8900a:.agents/docs/proposed/feature/2026-11-22-a-project-s-agent.md`.

## Built

- **A wake holds its project.** The service keeps a project open while a run waits
  with input queued (`packages/texra/src/controllers/server/serve.ts`), and a wake
  not yet due when its process stopped is waited for again at the next open
  (`continueWakeHolders`,
  `packages/texra/src/controllers/session/openProjectSession.ts`).
- **Compaction keeps the newest messages and earlier summaries**
  (`rangeOf`, `packages/harness/src/agent/runtime/run/compaction.ts`).

## Open

1. **Which run is the project's agent (R1).** A run id in the project's own state, as
   a row of TeXRA's settings catalog. The first message sets it, not opening, so no
   empty run exists. A recorded run that cannot be read counts as none, with a
   `warn`. **Start over** clears it and deletes nothing.
2. **Every host opens a project on it (R2).** Desktop, the extension and bare
   `texra`. A new conversation stays one action away. The task list shows the agent
   first, marked.
3. **A turn nobody asked for shows why (R4).** A turn that a wake started shows the
   note that started it. Not checked: which hosts already do.

Afterwards, if measured to help: let the run edit its context before it is
summarized; let a fork or model switch cross providers by lowering the other
protocol's messages to plain content (`packages/llm/src/message.ts`).

## For the owner

1. **Does a project open on its agent, or on a new conversation?** Recommended: on its
   agent. The other choice keeps the habit this is meant to end.
2. **Is there a spending limit on turns a wake starts?** Recommended: not at first.
   They are visible, can be stopped, and children are capped.
3. **Do long-lived forks keep notes of their own?** Recommended: no.

Not part of this: an agent over several projects, starting at login, recurring
schedules, the background service on Windows.
