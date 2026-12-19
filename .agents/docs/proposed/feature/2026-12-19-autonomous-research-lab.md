# Autonomous Research Lab: let TeXRA choose the next test

Status: proposed

## Decision

Build toward a lab now, without first building a larger team. Give one researcher
with a changing mathematical project a way to delegate a **research question**
across sessions. They set what must stay true. TeXRA chooses a test, performs
it, changes course on evidence and returns when the next decision belongs to
the researcher. A single model can do this. Parallelism is an optimization.

The [research teams proposal](2026-12-19-research-teams.md) owns execution
reliability and the comparison of one reviewer with a team. Keep those gates.
This proposal asks a separate question: does TeXRA make a better next decision
after the researcher changes a constraint, even with one worker in both cases?
Test this before adding more roles. No release commitment.

**First users:** theorists with a conjecture, an unfinished argument and a
small executable or formal check. They already keep source files in a project,
can identify the point of uncertainty and can judge the value of a negative
result. Do not start with automatic paper generation, broad autonomous web
exploration or a shared institute dashboard.

**Return visit:** the researcher comes back because a result changed which
calculation they should do tomorrow. The durable asset is a set of independently
inspectable arguments, counterexamples and scope decisions they can take to
another model or collaborator. Never require access to old chats to use them.

## What the researcher sees

Start from a selected claim in the existing project. Ask only about ambiguities
that change the work. Show the proposed boundaries before launch:

> Does synchronous neighbor averaging always recover the initial arithmetic
> mean? Preserve all connected graphs and all initial states. If false, compare
> local corrections. Do not edit the manuscript. Use only the selected inputs
> and approved compute. Return after a decisive result or the agreed limit.

A return view, not a model transcript:

> **The original claim is false.** Three vertices suffice. Keeping half of each
> node's own value removes oscillation but gives 1/2 instead of 1/3.
>
> **Next decision:** May a node know the total number of vertices? If yes, a
> symmetric update has a short proof. If not, investigate a neighbor-degree
> rule. No manuscript changes. [Inspect witness] [Compare constraints]

An unanswered question is not a request for more tokens. The user can also
archive the result. If the brief already permits either correction, investigate
within that scope instead of asking. If it asks only whether the original claim
is true, stop at the checked counterexample. Do not spend the remaining budget
finding repairs. Show elapsed time, cost including work still in flight, pending
permissions and stop separately from the scientific result.

## How to decide what to do next

1. Restate the claim with its quantifiers, allowed changes and what would
   disprove it. Record the source revision and what decision this check informs.
2. Identify the cheapest observation on which the live alternatives disagree.
   Before running it, say what changes for each outcome. If every outcome leads
   to the same decision, skip it unless an independent replication is required.
3. Prefer a small exact witness to a sweep, a conservation check to a long
   simulation, and a distinct check to a second vote. Start parallel work only
   when one result would not immediately cancel the other. Reserve enough
   resources to check and explain the result before exploring another branch.
4. Check the observation against the original question. Give a fresh checker
   the statement, inputs and acceptance condition before the proposed answer.
   A separate model context reduces anchoring but is not independent evidence.
   Try a different method. Preserve disagreement; do not average verdicts.
5. Choose the next permitted action or stop. Stop on a decisive answer, no new
   discriminating test, insufficient checking budget, missing permission,
   unusable inputs or an unresolved choice of objective. A failed computation
   is not a failed hypothesis. Record what new information would allow a restart.

For exploratory work that cannot specify a refutation yet, return competing
hypotheses and their distinguishing predictions. Let the researcher promote one
to a testable question. Never treat a ranked idea as a finding. If many variants
were screened, disclose the search and use fresh data for confirmation where
required; a reused selection score is not a confirmatory result.

## Worked example: where apparent progress misleads

Synthetic demonstration, not a discovery or an evaluation of TeXRA. Let a
finite connected simple undirected graph have $n \ge 2$ vertices, adjacency
matrix $A$, degree matrix $D$ and Laplacian $L=D-A$. Each synchronous step
multiplies a real column vector by $P=D^{-1}A$. All nodes are to converge to
the initial arithmetic mean for **every** initial vector.

On the three-vertex path, $(0,1,0)$ and $(1,0,1)$ alternate. Replacing $P$ by
$(I+P)/2$ gives the constant $1/2$ in a single step from the first vector. It
stays there. The target was $1/3$. Thus two distinct things went wrong:
periodicity and a wrong invariant. The second test is more informative than
running the first trajectory for longer.

Both rules conserve $d^T x$ for the degree vector $d$, since $d^T P=d^T$.
They preserve constants, but on irregular graphs the conserved weighted mean
can differ from the arithmetic mean. A connected graph makes the walk
irreducible. Adding a positive diagonal makes it aperiodic, so its powers
converge to consensus with weights proportional to degree. On a regular graph
these weights are uniform, but the original walk can still oscillate, as on
one edge. These are mathematical arguments, not kernel checks.

**A different algorithm, not a proof of the original claim.** If global size
is allowed, use $W=I-L/n$. Every edge weight is $1/n$; each diagonal entry is
at least $1/n$. Symmetry and row sums of one conserve the arithmetic mean.
Connectedness and the positive diagonal make the chain irreducible and
aperiodic; its unique stationary distribution is uniform. If only neighboring
degrees are available, instead use edge weights $1/(1+\max(d_i,d_j))$ and
put the remaining mass on the diagonal. Each row spends at most
$d_i/(1+d_i)<1$ on neighbors, so the same proof applies. This variation needs
degree exchange; do not assume that is allowed. Neither argument covers
asynchronous or directed updates. The local variant is not in the table.

The [reproduction script](../../evidence/2026-12-19-autonomous-research-lab/averaging.py)
uses only the Python 3 standard library. It enumerates the labeled connected
graphs on 2 through 5 vertices (1, 4, 38, 728 respectively) and checks
conservation on each standard basis vector using rational arithmetic. For
each update matrix $M$ it computes the support of $M^k$ at $k=(n-1)^2+1$.
The entry $(M^k)_{ij}$ is positive precisely when a walk from $i$ to $j$
can take exactly $k$ steps along positive entries of $M$.

Why does this one power suffice? With a positive diagonal one can follow a
shortest path and wait at the destination for the remaining steps. For the
original walk on a bipartite graph, the indicator of one part alternates
with its complement. On a nonbipartite graph an odd cycle gives walks of
both parities between any two vertices. A shortest walk of prescribed parity
never visits the same vertex twice at times of the same parity, since one
could delete the intervening steps. Its length is therefore at most
$2n-1 \le k$ for $n\ge 3$. Choose the parity of $k$ and fill any remaining
steps by walking back and forth along one edge.

If every entry of $M^k$ is at least $\varepsilon>0$, each row contributes
the same term $\varepsilon\sum_j x_j$ to its average. The remaining weights
sum to $1-n\varepsilon$, so after $k$ steps the range of the coordinates is
at most $1-n\varepsilon$ times its former value. The minimum cannot decrease
and the maximum cannot increase. Hence they converge to a common limit.
The table counts each graph once per rule.

| Update                           | Always arithmetic mean | Consensus but not always arithmetic | May oscillate |
| -------------------------------- | ---------------------: | ----------------------------------: | ------------: |
| Neighbor average                 |                     15 |                                 538 |           218 |
| Half self, half neighbor average |                     19 |                                 752 |             0 |
| Symmetric step using graph size  |                    771 |                                   0 |             0 |

**Second visit is the real demo.** The researcher forbids global size, allows
neighbor-degree exchange and asks for a revision. Keep both negative results.
Do not call the size-based proof false; it is now inapplicable. Carry forward
the symmetry argument, recheck diagonal positivity for the new weights and
show a proposed diff with the new communication requirement. If the researcher
instead switches to directed graphs, recheck every use of symmetry. If they
allow only wording edits, do not change the algorithm. Three continuations of
one history must yield three different next actions.

## What survives a restart

Keep three questions separate in every report:

- **Execution:** did the run finish, pause or leave an unknown outcome?
- **Evidence:** what was checked, against which statement and inputs, by which
  method, with what limitations? A numerical check, human review and formal
  proof are not successive labels on a universal confidence scale.
- **Applicability:** does that result still answer the active question under
  the current constraints? A correct answer to an older question stays correct
  in its original scope. A missing artifact makes replay unavailable, not false.

For the pilot use a short ordinary project note plus source artifacts, not a
new storage format. Record the question verbatim, assumptions, source revision,
relevant dependencies, exact check or witness, outcome, rejected approaches
with reasons, remaining uncertainty and next decision. Show changes relative
to the last accepted note. Keep the note as research material, not executable
instructions, authority to spend, or a duplicate queue. Reconstruct execution
from the existing SQLite history. No new graph database, scheduler, task type
or second writer. If dependencies are unclear, request recheck rather than
silently reuse. An unrelated prose change should not require reproving a lemma.

**Current boundaries to respect:**

- [Goal](../../../../docs/guide/configuration.md#goal-mode) can complete when
  no requirement failed but some were unverified. A report should expose
  those open checks. Its post-round spending threshold is not a hard cap;
  its command approvals do not constitute a read-only sandbox.
- [Independent tasks](../../../../docs/guide/multi-agent-workflows.md) can
  outlive the caller. Exclude them from the pilot. Treat an interrupted call
  as unknown; inspect artifacts before retrying. Do not equate reuse of a
  completed helper with a fresh replication.
- [Memory](../../../../docs/guide/memory.md) is editable working context, not
  authoritative evidence. [Lean checks](../../../../docs/guide/lean.md) on
  selected files do not establish correspondence to prose or audit every
  imported axiom. Inspect the exact statement, dependencies and assumptions.

Use the existing theory program mechanism and shared progress surface if the
pilot earns implementation. Run first in a supervised disposable workspace
with approved inputs. Do not describe a prompt as containment. Before unattended
use require enforceable file, command and data-transfer restrictions, control
of all descendant work, and accounting for in-flight calls. Reserve a known
upper cost before starting work against a hard limit; if unavailable, decline
that promise. On stop, block new launches, cancel owned work, and report any
unconfirmed termination. Recheck permissions on resume. Never infer consent to
publish, contact collaborators, send private data, or apply a manuscript diff.

## Test against an excellent handoff, not a weak chatbot

**First two weeks:** ask five consenting researchers for two unfinished,
shareable questions each. Before seeing suggestions they record their intended
next action, acceptable evidence and one realistic constraint change. Keep
private materials out of repository fixtures. Manually deliver the return view
before building UI. Ask them to replay a finding and resume without the original
chat. Observe where they reopen the transcript and why.

**Paired pilot:** start from identical first-session files, evidence and budget.
Reveal the same constraint change only in a fresh second session. Compare:

- A: Goal with an excellent handoff containing findings, assumptions, failed
  attempts, evidence links and ranked next steps.
- B: the same resources, plus explicit re-evaluation of applicability and a
  requirement to choose a test whose outcomes lead to different decisions.

Allow the same artifacts and checks in both cases. Charge preparation, retries,
verification and handoff maintenance. Same model version, worker count, tools,
time and spend ceilings; randomize order and isolate contexts. No silent extra
turns. Normalize report layout and blind outside reviewers to the condition.
Show the project owner only one randomly assigned version before recording
what they actually do next; never claim two independent user observations from
one person reading both outputs.

**Primary measure:** per assigned project, did the second session reach a
predefined, independently replayable milestone under the changed constraints?
A valid counterexample or a justified stop can count when specified in advance.
Count unresolved timeouts as misses. Publish paired wins, losses, ties and
individual failures. Also measure researcher minutes to a defensible decision,
repeated invalid work, total spend and voluntary return with a second question.
Changing one's mind is not by itself a success.

**Decision after ten pairs:** a false claim of verification, unapproved action
or silent change of objective blocks expansion. If B wins no more often than A
and saves no review time, ship the handoff alone. If promising, separate the
benefit of dependency rechecking from experiment selection by removing each
in turn. Use observed variability to plan a larger study with a prespecified
minimum worthwhile benefit. Ten cases are for discovering failure modes, not
for advertising a speedup. Test parallelism separately.

## From one question to a lab

1. **One question, two visits.** Return a replayable result and a defensible
   next step. Demonstrate a correct stop, not just a successful computation.
2. **One project, several questions.** When two conclusions depend on the same
   unverified lemma, test it once before polishing either manuscript section.
   Show precisely which conclusions are affected if it fails. Expand only if
   real projects exhibit repeated shared dependencies.
3. **A continuing research direction.** With explicit authorization, revisit
   a blocked question when a named input changes, not merely because time
   passed. Show what changed before requesting further resources. Silence is
   the right result when there is no new evidence.
4. **A lab with collaborators.** Share inspectable results, independently
   replayable checks and proposed changes. Separate permission to read,
   compute, approve and publish. Only then consider remote capacity or teams.

If models become much stronger, retire unnecessary coordination. Preserve the
scientist's question, evidence, decisions and ability to withdraw authority.

## Research informing the choices

- [Co-Scientist](https://arxiv.org/abs/2502.18864) explores generation,
  critique and ranking of hypotheses. Ranking is useful for choosing a test,
  not for accepting a result.
- [Kosmos](https://arxiv.org/abs/2511.02824) describes structured shared state
  and report citations. The authors' statement checks illustrate why
  traceability and correctness need separate review.
- [FunSearch](https://www.nature.com/articles/s41586-023-06924-6) pairs model
  proposals with an evaluator. Start where useful checks already exist.
- [The AI Scientist-v2](https://arxiv.org/abs/2504.08066) explores a pipeline
  through manuscript generation. We choose a different endpoint: a decision
  the researcher can defend, even if it ends a project.
- [PaperBench](https://arxiv.org/abs/2504.01848) uses author-informed rubrics
  for replication; borrow the decomposition, not its scores.
- [Why Do Multi-Agent LLM Systems Fail?](https://arxiv.org/abs/2503.13657)
  separates system design, inter-agent misalignment and verification failures.
  Investigate these separately before attributing failures to model ability.

These papers inform the design; none validates this product or its demand.
