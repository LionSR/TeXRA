# Programs: how they work

A program is a short script provided by a plugin. You or the assistant can
invoke it by name to launch helper agents and verify their work
programmatically, rather than relying only on prompt instructions. For the list
of programs, see [The assistant and programs](./programs.md).

A program is started in one of two ways:

- ask the assistant, which proposes the run for you to approve;
- run `texra run <program> --input …` in the terminal.

## How a program runs

```mermaid
sequenceDiagram
    participant User
    participant Assistant
    participant Program
    participant Helper agent

    User->>Assistant: "Referee section 2 of main.tex"
    Assistant->>User: Proposes a program run (annotate, files, instruction)
    User->>Assistant: Approves
    Assistant->>Program: program('annotate', { prompt, inputFiles })
    Program->>Helper agent: Task prompt and input files
    Helper agent-->>Program: Edits the files in place, then replies
    Program->>Program: Verifies the files in code
    Program-->>Assistant: Verification result and helper reply
```

1. **Helper agent execution.** The program launches a helper agent with a
   system prompt, task-specific tools (file and shell tools, plus Lean tools
   for Lean programs), your instruction, and the target file names. The helper
   reads and edits your project files directly until it finishes. You can
   monitor progress in the [Tasks view](./progress-board.md).
2. **Programmatic verification.** Each program checks the modified files in
   code:
   - `annotate` compares each file against its initial contents and flags any
     change other than added `\criticize{}` comments.
   - `prove` and `lean-simplify` check the files with Lean for errors, `sorry`
     placeholders, and new axioms.
   - `blueprint` runs `leanblueprint web` and `leanblueprint checkdecls`.
3. **Combined result.** The program returns the verification results alongside
   the helper agent's reply, explicitly reporting unfinished work regardless of
   what the helper's summary claims.

`transcribe` and `lean-search` run a single helper agent and return its reply
directly.

Programs modify your project files directly without staging changes in run
storage or requiring an accept step. Review the changes in your editor or with
`git diff`, and commit beforehand if you want to revert large changes easily.

## Custom multi-step workflows

For workflows not covered by a built-in program—such as multiple revision
rounds with a critic step, parallel drafts in separate copies of the project,
compiling after every edit, or generating a `latexdiff` against the
original—the assistant writes a [script](./multi-agent-workflows.md) that
coordinates helper agents and shell commands. Describe the procedure you want
in your prompt.
