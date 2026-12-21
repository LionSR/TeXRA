# The assistant and programs

TeXRA uses a single assistant for all tasks. To start a task, open the TeXRA
panel (or run `texra` in a terminal), describe the task and target files, and
send the message; no mode or agent selection is required.

The assistant reads your project, edits files, runs shell commands, searches
the web and your Zotero library, runs Wolfram and Python computations,
works on Lean 4 proofs, and compiles your documents. For larger tasks, it can
take one of two approaches:

- **Start a program**: launch a predefined workflow that programmatically
  verifies its output—for example, inserting referee annotations while checking
  that the original text is unchanged. The built-in programs are listed below.
- **Delegate to a helper agent**: launch a helper agent configured with only
  the tools required for that subtask, then review the result before using it.
  Multiple helper agents can run in parallel; see
  [Multi-agent workflows](./multi-agent-workflows.md).

You can also run any program directly by name from the terminal.

## Starting a program

- **In a chat**: describe the request in natural language (for example,
  "referee section 2 of main.tex") or name the program directly ("run the
  annotate program on main.tex"). The assistant proposes the run in a card
  showing the program, instruction, and files; approve it, or select **Edit**
  to change those fields first.
- **From the terminal**: `texra run <program> --input <file>`, with an
  optional `--instruction`:

  ```bash
  texra run annotate --input paper.tex --instruction "Flag every unclear step in Section 3"
  texra run transcribe --input notes-page1.jpg --input notes-page2.jpg
  ```

  Every program requires at least one `--input` file. Passing an unrecognized
  program name prints the list of available programs. See the
  [CLI guide](./texra-cli.md#running-programs) for additional flags.

The assistant can start programs only while the **Multi-Agent Workflow**
plugin is on (**Settings → Plugins**, or `/plugins` in the terminal chat). It
is on by default.

## How a program runs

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

## LaTeX programs

| Program      | What it does                                                                                            | What the instruction specifies                                                                                  |
| :----------- | :------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------- |
| `annotate`   | Reviews the `.tex` files by inserting `\criticize{}` comments in place without modifying existing text. | The review perspective (for example, a first-time reader). If omitted, it reviews the mathematics as a referee. |
| `transcribe` | Converts media files (handwriting, scans, or audio, detected from file type) into a new LaTeX file.     | The output filename and any content details, such as speaker names.                                             |

### `annotate`

Each comment has the form `\criticize{comment}{severity}{confidence}`, inserted
at the location of the issue. Severity ranges from 5 (invalidates a main claim)
down to 1 (cosmetic), with 0 for a verified point; confidence ranges from 1 (a
guess) to 5 (certain). When the helper agent finishes, the program compares
each file against its initial contents: only the added comments and the macro
definition are allowed to differ, and the final report lists any file with
other modifications.

```
Read as a first-time reader and mark every place where you lose the thread.
```

### `transcribe`

For images, `transcribe` converts handwritten or scanned mathematics into LaTeX
that matches the notation of the context files. For audio, it writes a
transcript with timestamps, speaker labels, and spoken mathematics typeset as
equations; audio requires a model with native audio support (see
[Working with figures](./working-with-figures.md)). It writes to
`transcript.tex` unless the instruction specifies another filename, and it will
not overwrite an existing file.

## Other tasks

Tasks such as polishing or rewriting a draft, applying review comments,
creating slides or a poster, auditing a manuscript, searching the literature,
deriving a result, running numerical experiments, writing or reviewing code,
fixing a LaTeX build, or comparing versions with `latexdiff` do not have
dedicated programs. Request them directly in chat (for example, "polish section
2 of main.tex and show me the latexdiff", "turn this paper into a 15-slide
Beamer deck", or "find recent papers on tensor-network contraction"). The
assistant edits files in place, compiles them, and runs `latexdiff` directly;
when testing multiple approaches, it can work on copies of the project and keep
the best result. Depending on the task, it handles the work itself or creates a
helper agent configured with the necessary instructions and tools; see
[Multi-agent workflows](./multi-agent-workflows.md).

## Lean programs

The Lean plugin provides four programs: `prove` completes proofs in `.lean`
files and reports whether Lean detects any errors, `sorry` placeholders, or
newly declared `axiom` statements; `lean-simplify` refactors proofs toward
Mathlib conventions without changing theorem statements, using the same
verification check; `blueprint` creates or updates a LeanBlueprint document and
reports whether `leanblueprint web` and `leanblueprint checkdecls` succeed; and
`lean-search` identifies relevant definitions in Mathlib and the current
project for a given statement or API and reports what is missing.
See [Lean 4 proofs](./lean.md#lean-programs).

## Custom programs

Plugins can provide additional programs, and the assistant can save custom
programs in project memory for reuse in later conversations. See
[Customizing TeXRA](./customizing.md).

::: info If you used 0.40
The agent menu and the `--agent` CLI flag have been removed. Tasks previously
handled by dedicated agents—reviewing, searching, proving, deriving, numerical
computation, coding, simplifying, testing, fixing LaTeX, running `latexdiff`,
polishing text, and creating slide decks or posters—are now standard chat
requests rather than separate programs. The former Lean agents are now the
programs `prove`, `lean-simplify` (previously `leanSimplifier`), `lean-search`
(previously `leanSearch`), and `blueprint`. Custom agent files are no longer
loaded; see [Customizing TeXRA](./customizing.md).
:::

## Next steps

- [Multi-agent workflows](./multi-agent-workflows.md): helper agents and scripts
- [Research tools](./research-tools.md): literature and computation
- [Models](./models.md): choosing a model
