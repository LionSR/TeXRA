# TeXRA 2027: research teams that leave checkable work

Status: proposed

A researcher should be able to leave a project overnight and return to a
checked result, a counterexample, or a precise open question with the work
needed to resume. Start with mathematicians repairing a disputed step in a
LaTeX proof. Do not make them design a team or read every conversation.
Treat cheaper parallel inference as a hypothesis, not a dependency.

## First experience

Select a lemma and ask whether its hypotheses suffice. Show the proposed
check, allowed edits, time and spend before expensive work. Start with a
read-only investigation. Return one decision card, for example:

> Missing hypothesis. The proof uses compactness at step 3. See the
> counterexample and the proposed diff. The revision compiles; its proof
> has not been formally checked. Review the stronger assumption before applying.

This is illustrative copy, not a finding. Link each assertion to the exact
source revision and relevant evidence. Distinguish a build, a numerical
check, a human review and a kernel-checked proof. Show disagreements and
failed checks first. A changed input makes dependent checks stale. Only
apply approved edits against the reviewed revision; otherwise show a new diff.

## Delivery order and release gates

**First two weeks — make one long run recoverable.** Investigate repeated
completion lines, queued messages and a rejected request larger than the
visible context estimate separately. Identical titles do not establish
identical runs; last reported usage is not the next request size. First
replay against the in-progress delivery and progress-view changes. Compare
child identities, durable commits, deliveries and projected rows. Measure
request contributions after assembly, including tool results, attachments
and provider-specific overhead, without recording content. Label estimates.

Use synthetic bursts of distinct children with identical titles, redelivery
of one completion, interruption during delivery and a single outsized result.
Require one logical completion per child, no lost user instruction, and the
same outcome after resume. Keep full results retrievable; send bounded
summaries with references. Reserve output space. Compact or pause before
sending a known oversized request; never retry the same rejected payload.
Show the blocker and a way to narrow the next request without starting over.
Group progress by work item, not by repeated headings. Preserve drill-down.

**Weeks 3–6 — pilot one proof-review workflow.** Use an existing program
with a proposer and an independent checker. Give the checker the statement
and sources before revealing the proposed argument. One coordinator owns
the proposed patch. Stop on a decisive counterexample, exhausted budget,
user stop or a decision requiring the researcher. Enforce approvals across
children; do not promise a hard spend cap if in-flight costs can exceed it.
Resume from the outstanding question, not a full transcript replay.

**Weeks 7–12 — decide whether parallelism earns its cost.** Run paired
single-agent and team trials on the same 30 synthetic or licensed cases:
10 valid arguments, 10 missing assumptions and 10 insufficient-evidence
cases. Freeze model, source revision, tools and total cost ceiling. Blind
reviewers to the arm. Count correct decisions with reproducible evidence
per assigned case, including timeouts as misses. Report false verification
claims, researcher review minutes, elapsed time and total spend separately.
Publish paired counts, not a speedup inferred from worker count.

Pilot gate: no false verification claims, no unauthorized writes, and
at least as many supported decisions with 20% lower median review time
under the same budget. Include unfinished reviews at the review time limit.
This screens for a larger trial; it does not establish safety. If it fails,
keep single-agent execution as default and retain the evidence view.

**Rest of 2027 — expand only on demonstrated reuse.** Next test reproducing
a figure from code and data, then checking citations against primary sources.
Reuse revision tracking, evidence links and review actions. Measure how often
researchers return with a second real task within four weeks. Defer a general
team builder, autonomous large fan-out and a marketplace until repeated
workflows justify them.

## Ownership

Prefer a program and a projection of existing session history over a second
scheduler or task database. The harness owns delivery, resume and request
budgeting; the model layer owns provider encoding. TeXRA owns research
semantics and the shared progress view. Keep evidence in ordinary project
files and durable session facts in SQLite. Desktop, extension and CLI must
agree on outcome, stop and pending decisions. No renderer-side deduplication.
