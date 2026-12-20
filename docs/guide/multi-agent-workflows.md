# Multi-agent workflows

<script setup>
import CliSubagentsHero from '../.vitepress/components/CliSubagentsHero.vue';
</script>

When a task is too large for a single pass (such as checking every derivation
in a long calculation, testing a conjecture from multiple approaches, or
auditing a multi-file paper), the assistant divides it into subtasks. It
assigns each subtask to a helper agent configured with task-specific
instructions and only the required tools, or invokes a
[program](./programs.md). The assistant reviews each result before using it.

You do not need to configure helper agents manually: describe the task, approve
the assistant's proposal, and monitor each helper as a child run with its own
transcript in the Tasks view.

## Turn-by-turn delegation vs. workflow scripts

Most of the time the assistant launches helpers or programs one turn at a time:
it starts independent subtasks together, continues working while they run,
reads each result as it arrives, and decides the next step. Helper agents do
not communicate directly with one another; all results return to the assistant.
This pattern fits workflows where each step depends on the previous result.

When the fan-out and join structure is known in advance, the assistant writes a
short JavaScript script instead, running the subtasks in parallel and combining
the results. Common patterns:

- **Fan out, then merge.** Fix or audit several files in parallel, then pass
  the corrected files to one joining step.
- **Pipeline per item.** For each section, find its claims, then verify each
  claim.
- **Survey and decide.** Run several independent analyses that each return a
  concise result, then select the best result or pass all results to a
  synthesis step.

For larger tasks, the assistant runs multiple scripts in sequence, reviewing
each result before writing the next, and leaves user decisions outside the
scripts.

A script looks like this:

```js
section('Fix');
const drafts = ['drafts/a.tex', 'drafts/b.tex'];
const fixed = await Promise.allSettled(
  drafts.map((file) =>
    subagent(`Fix the spelling errors in ${file}. Change nothing else.`, {
      system: 'You copy-edit LaTeX files in place with your file tools.',
      tools: ['read_file', 'edit_file'],
      label: `Fix: ${file}`,
    }),
  ),
);
// The drafts whose fix finished.
const corrected = drafts.filter((_, i) => fixed[i].status === 'fulfilled');
section('Review');
return program('annotate', {
  prompt:
    'Read the two drafts together and mark where they contradict each other.',
  inputFiles: corrected,
});
```

This fixes two drafts in parallel with a helper agent each, then reviews the
corrected files together with the `annotate` program. `Promise.allSettled`
keeps the fixes that succeeded, so a failed fix is left out of the review
instead of stopping the script. A finished call resolves to its result:
the reply (`response`), the files it edited (`files`), a value it submitted
(`structured`), and what it spent. Besides `subagent(...)` and `program(...)`,
a script can call `self(...)` (the assistant again, for example with a
second model as an independent check, or in a git worktree of its own
through `working_directory` on a fresh, unforked child) and any other tool the assistant has. TeXRA records every call, so when the assistant runs an interrupted
script again, the helper agents that had finished are reused.

For independent work, the assistant can start a new **task** (`task(...)`),
creating a separate top-level conversation in the same project. It appears in
your task list, prompts for its own approvals, and can be answered and
continued directly. Stopping the originating conversation does not stop the
spawned task, and its result is not returned unless the calling assistant
explicitly requests it. The assistant can give the task a title, its own
instructions and another folder to work in; it stays a task of this project,
in your task list here. For a task under another folder's own history and
settings, the assistant runs
`texra tasks start --cwd <folder> --instruction <prompt>` instead.

A [goal](./configuration.md#goal-mode) uses the same script mechanism: a loop
of rounds, each verified by a judge, that runs until all requirements pass, a
round requires user input, or the spend cap is reached.

## Script execution

1. **Script approval.** Before execution begins, the script is shown in an
   approval request with its title and full source. Approving it covers every
   helper agent and program launched by the script. **Approve** (`y`) runs it;
   the ▾ menu next to it offers **Approve all agent work in this task** (`a`),
   which also auto-approves subsequent agent work, file edits, and shell
   commands in the task. **Reject** (`n`) declines the request, and **Add a
   note…** sends revision instructions to the assistant. A helper or program
   started outside a script requires separate approval.
2. **Calls grouped by section.** The script card displays one nested card per
   call, grouped under the active section at the time of the call. Each card
   shows the helper or program, its model, its input files, and its status:
   running, finished, reused (an identical call already completed, so it was
   not re-executed), skipped, or failed. Completed calls also show elapsed time
   and cost. When a child run requires approval—such as for a file edit—select
   **Review** to open it.
3. **Open a child run.** A call's card opens the child run it launched, with
   its own transcript.
4. **Skip a call.** Stopping a child run marks its call as skipped; the script
   then continues or stops depending on its error handling. Skipped calls are
   not retried automatically; ask the assistant to rerun a call if needed.
5. **Final result.** When the script completes, the assistant receives its
   return value and final log lines. A program edits project files in place and
   returns its verification summary.

<CliSubagentsHero />

<p class="hero-caption">A chat in the CLI. Helper agents started by a script appear in the agent list, each with its own transcript.</p>

## Background scripts

By default, a script runs synchronously as a tool call, and the assistant waits
for it to finish. It can also run a script in the background: the assistant
keeps working, and the result arrives as one follow-up with a summary line
(calls that succeeded out of the total, cost, duration, and the files produced).
Stopping that background run stops the script and its children. In a one-shot
`texra run` the script always runs in the foreground.

## Resume

Every call a script makes is recorded as it finishes. If the app restarts
while a script runs, the script is not run again when you resume the task: it
is shown as interrupted, with an unknown outcome, and so are the calls it left
running and the helper agents it was waiting for. The assistant reads that and
decides what to run again.

A finished helper agent is reused by a later identical `subagent` or `program`
call in a script of the same run, matched on its prompt, options, and the contents of its
files. If a script fails or is interrupted partway through and the assistant
submits a script again, the helper agents that had completed return their
cached results as **Reused** at no additional cost. Editing one of a call's
files causes that call to run again.

In the CLI, `texra resume <id>` continues an interrupted task. See
[Task history](./texra-cli.md#task-history).

## Limits

- A script starts at most 1000 agents. Reused calls do not count.
- **Agents at once** (**Settings → Agents → Advanced**, or `/config` in the
  terminal chat) sets how many agents one task runs at once; by default it
  matches the machine's CPU count.
- The script's own JavaScript execution is limited to 30 seconds of CPU time
  and 64 MB of memory. Time spent awaiting agent calls does not count toward
  this limit, so it terminates only unawaited CPU-bound loops.
- The wall-clock timeout defaults to 60 minutes and can be increased up to 24
  hours.
- Each call can specify a spend cap in USD; if exceeded, the child run is
  terminated.

## Turning it off

The **Multi-Agent Workflow** switch on **Settings → Plugins** (or its row in
`/plugins` in the terminal chat) lets the assistant start helper agents and
programs. It is on by default. When it is off, the assistant handles tasks
directly, and you can still start a program with `texra run`.

In a headless `texra run`, interactive approval prompts cannot be shown, so the
specified approval policy determines whether the script runs and which edits or
shell commands its helper agents may execute.

## Troubleshooting

**The assistant does not delegate tasks.** Check the **Multi-Agent Workflow**
switch. If it is on, request delegation explicitly (for example, "split this
across helpers, one per section").

**The script stopped with a wall-clock timeout.** A large fan-out on a slow
model can exceed 60 minutes. Ask the assistant to resubmit the script with a
longer timeout or in the background; completed calls are reused.

**"The script used its 30000ms CPU budget".** The script's own code ran for 30
seconds, which usually indicates a CPU-bound loop that does not await any agent
or tool call. Ask the assistant to fix the loop and resubmit the script.

**"Another agent call of this script has the same prompt, options and
files".** Two calls in the script have identical prompts, options, and input
files—typically from a retry loop or duplicate parallel calls. Ask the
assistant to differentiate each call's prompt or parameters.

**A call shows Failed while the script continued.** The script caught the
failure. Open the failed call's child run to inspect the error, and ask the
assistant to retry it; a failed call is not reused, so resubmitting the script
retries it.

## Next steps

- [The assistant and programs](./programs.md): the programs a script can start
- [Programs: how they work](./agent-architecture.md): what one program does
- [Agent integrations](./agent-integrations.md): Codex, Claude Code and MCP servers
