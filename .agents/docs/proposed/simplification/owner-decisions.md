# Decisions waiting on the owner

- `2026-11-27-how-a-report-reaches-the-receiving-model` (deleted; `d54e7c5:.agents/docs/proposed/architecture/2026-11-27-how-a-report-reaches-the-receiving-model.md`), design A: every item a run receives already has its own part and a harness-written header naming its sender (`<run-message from agent>`, `<subagent-result id agent>`, `<wake-note>`); decide whether the entry agent's text says what each header means (a claim to check, a peer's message, the run's own reminder), a bundled-prompt change.
- Same note, "asking the person": decide which request kinds (`bash`, `toolEdit`, `proposal`, `planApproval`) become explicit calls a run makes to ask the person, and which go away with blanket review, a change to review a person would miss.
