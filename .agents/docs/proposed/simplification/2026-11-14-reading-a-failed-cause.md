# Reading a failed cause: open items

Date: 2026-11-14
Status: proposed
Origin: the harvest of earlier scheduled audits (a code-debt report and the
"left undone" sections of merged PRs), checked on `main` on 2026-11-14. The
sentence, log-payload and decision readings of a `Cause` each got one owner
since; this note keeps the one reading still decided per site. The earlier
text is in git history.

## Open

1. **Interrupt-only reads disagree with the run's outcome on a mixed
   cause.** `outcomeFromCause` and `readCause`
   (`packages/harness/src/agent/runtime/causeReading.ts`) read any interrupt
   in a cause as the run's stop, even when a finalizer then failed (an
   interrupt beside a defect). The sites that ask `Cause.hasInterruptsOnly`
   read the same cause as a failure: in the harness,
   `packages/harness/src/agent/runtime/runRegistry.ts`,
   `packages/harness/src/agent/runtime/AgentRunLifecycle.ts`,
   `packages/harness/src/agent/followUp/ToolUseFollowUp.ts` and
   `packages/harness/src/effect/requestAnswerer.ts`, and more in the app and
   the hosts. First noted in #14307. Decision: whether a mixed cause is a
   stop at these sites too. If so, they ask the one reading; if a site means
   "nothing but an interrupt" on purpose, its comment says why.
