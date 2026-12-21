<script setup>
import LeanToolsHero from '../.vitepress/components/LeanToolsHero.vue';
import LeanProofHero from '../.vitepress/components/LeanProofHero.vue';
import LeanProjectCommands from '../.vitepress/components/LeanProjectCommands.vue';
import CliLeanHero from '../.vitepress/components/CliLeanHero.vue';
</script>

# Lean 4 proofs

TeXRA runs a Lean 4 language server for your project so the assistant can read compiler diagnostics, inspect tactic goal states at any cursor position, search Mathlib via Loogle, and run project builds.

## Prerequisites

All three hosts (VS Code, the desktop app, and the CLI) interact with Lean in the same way: each spawns a headless language server process (`lake env lean --server`) per Lake project and stops it when the last run using it finishes. As a result, TeXRA only requires `lake` to be available on your `PATH`.

::: tip Lake project required
Lean tools work only on `.lean` files inside a **Lake project**—a directory (or ancestor directory) containing a `lakefile.lean` or `lakefile.toml`. Without a lakefile, the language server cannot initialize. Create a project with `lake new myproject` or `lake init`.
:::

1. Install **elan** (the Lean version manager):
   ```bash
   curl https://elan.lean-lang.org/elan-init.sh -sSf | sh
   ```
   In VS Code, the official **Lean 4** extension (`leanprover.lean4`) can install elan and the Lean toolchain automatically when you first open a Lean file. It is useful for viewing and editing proofs in the editor, but TeXRA's tools do not depend on it.
2. Confirm it works in a fresh shell:
   ```bash
   lake --version
   ```
3. Open a folder containing a `lakefile.lean` or `lakefile.toml`.

<CliLeanHero />

<p class="hero-caption">TeXRA invokes Lake directly without relying on an editor extension, running the same <code>lean_*</code> tools against its own language server process across VS Code, desktop, and CLI.</p>

If you don't have elan yet, follow the [Lean community install guide](https://leanprover-community.github.io/install/).

## Activating Lean

The **Lean 4 Proof Assistant** switch under **Settings → Plugins** starts on. While it is on, Lean support starts when the assistant runs a Lean tool on a `.lean` file inside a Lake project. Turn the switch off to withhold the Lean tools and programs and stop the language servers.

::: tip Check that it's working
Open **Settings → Plugins** (<wa-icon library="texra" name="cube"></wa-icon>) → **Lean 4 Proof Assistant** (<wa-icon library="texra" name="beaker"></wa-icon>) to confirm your setup is detected. The panel shows whether `lake` was found and lists any active language servers.
:::

## Working on proofs

While that switch is on and `lake` is available on your `PATH`, the assistant
has access to the Lean tools below. In a single conversation, it can search Mathlib, write and
debug proofs, refactor them to Mathlib conventions, and update the
corresponding LaTeX paper. For larger formalization projects, it can delegate
subtasks to helper agents ([Multi-agent workflows](./multi-agent-workflows.md)),
or run one of the Lean programs when automated verification is needed.

## Lean programs

The Lean plugin includes four programs. Three execute fixed workflows that verify their output with Lean's tools before returning: each runs a helper agent on the specified files, runs the verification check, and reports the result. The fourth, `lean-search`, delegates a search query to a helper agent and returns its findings.

| Program         | What it does                                                                                                                                                                                                                                                        | Verification check                                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prove`         | Completes the proofs in the specified `.lean` files while preserving their theorem statements.                                                                                                                                                                      | Checks Lean diagnostics for every file: no errors, no `sorry` placeholders, and no newly declared `axiom` statements.                                                |
| `lean-simplify` | Refactors the specified `.lean` files toward Mathlib conventions (naming, style, generality, simpler proofs, and replacing custom proofs with library lemmas) without changing theorem statements.                                                                  | The same check as `prove`.                                                                                                                                           |
| `blueprint`     | Creates or updates a LeanBlueprint document's `.tex` files.                                                                                                                                                                                                         | Verifies that `leanblueprint web` succeeds and `leanblueprint checkdecls` resolves every `\lean` declaration in the built project. Requires the `leanblueprint` CLI. |
| `lean-search`   | Searches Mathlib and the current project for definitions matching the statement, API, or formalization question in the instruction, reporting exact and close matches (names, types, and imports) as well as gaps. Does not edit files unless a draft is requested. | None; returns the helper agent's report directly.                                                                                                                    |

Key details for running Lean programs:

- **Narrowing scope:** Pass an instruction to limit the job (for example `"prove only oddSum_eq_sq"` or `"add entries for the new lemmas in Basic.lean"`). For `lean-search`, the instruction is the question itself.
- **Verdict and checks:** Each checked program returns its verification verdict alongside the helper agent's summary. `prove` and `lean-simplify` check for new `axiom` declarations only in the files you pass, not in imported files; run `#print axioms` on a theorem for the full axiom audit.
- **Blueprints:** Initialize a new blueprint with `leanblueprint new`, then pass the generated files to `blueprint`. It stops immediately if the `leanblueprint` CLI is not installed (`pip install leanblueprint`).
- **Availability:** All four programs are exposed to the assistant only when `lake` is on `PATH`, matching the availability of the Lean tools.

```bash
texra run prove --input Proofs/Basic.lean --instruction "Prove the two lemmas about oddSum"
texra run lean-simplify --input Proofs/Basic.lean
texra run blueprint --input blueprint/src/content.tex
texra run lean-search --input Proofs/Basic.lean --instruction "Does Mathlib have the sum of the first n odd numbers?"
```

All four are always registered: `texra run` lists them beside the LaTeX programs, with or without Lean installed. `prove` and `lean-simplify` require `lake` on your `PATH`, since their verification relies on Lean diagnostics. Like every program, `lean-search` requires an `--input` file; pass the file relevant to the question. In the app, describe the task (for example, "finish the proofs in Proofs/Basic.lean") and the assistant proposes the program.

## What you can do

Describe the task in natural language, and the assistant selects the appropriate tools. The five Lean tools appear in the tool-call log as follows:

<LeanToolsHero />

<p class="hero-caption">The agent selects the appropriate tool (diagnostics, proof-state inspection, Mathlib search, file reload, or project build), and each call is recorded in the run log.</p>

### <wa-icon library="texra" name="alert"></wa-icon> Read diagnostics

```
Check Proofs/GroupTheory.lean for errors and fix the first one.
```

The `lean_diagnostics` tool reports compilation errors, type mismatches, unsolved goals, warnings, and hints with their locations. Use it to check whether a file compiles after each change.

### <wa-icon library="texra" name="search"></wa-icon> Inspect the proof state

```
What's the goal state at line 42 of Analysis/Limits.lean?
```

The `lean_inspect` tool reads the **tactic proof state** (`goal`), the **expected type** in term mode (`term_goal`), or the **type signature and docs** of an identifier (`hover`) at a given position: the same information Lean shows in its infoview.

<LeanProofHero />

<p class="hero-caption">The agent reads the unsolved-goals diagnostic, inspects the goal state, finds the right lemma, and iterates the proof until it compiles with 0 errors and 0 <code>sorry</code>.</p>

### <wa-icon library="texra" name="book"></wa-icon> Search Mathlib

```
Find a Mathlib lemma that says the sum of two continuous functions is continuous.
```

The `lean_loogle` tool queries [Loogle](https://loogle.lean-lang.org/) to search for lemmas by name, type signature, or referenced constants, so the agent uses verified Mathlib lemmas rather than guessing names. Like the other Lean tools, it is available only when `lake` is on your `PATH`.

### <wa-icon library="texra" name="sync"></wa-icon> Refresh a stuck file

```
The diagnostics for this file look stale. Restart the Lean server for it.
```

The `lean_file` tool restarts the language server's state for one file: it closes the file and opens it again, so Lean re-elaborates it and re-reads its imports. Edits to the file itself are picked up without it; use it when a file it imports has changed.

### <wa-icon library="texra" name="tools"></wa-icon> Manage the project

```
Download the Mathlib build cache, then build the project.
```

The `lean_project` tool runs project-wide commands without a target file, grouped into server control and project operations:

<LeanProjectCommands />

<p class="hero-caption">Both groups run across VS Code, desktop, and CLI. <code>fetch_cache</code> downloads the Mathlib build cache for the project.</p>

::: tip Toolchain setup
In VS Code, the setup assistant can run the Lean 4 extension's installers (install or update elan, install dependencies, select the default toolchain). In any host, you can manage your toolchain with `elan` and `lake` directly (for example `elan self update`, `elan toolchain install`, or `lake update`). Follow the [Lean install guide](https://leanprover-community.github.io/install/).
:::

::: tip Build output
`lean_project`'s `build` command starts a build but doesn't capture its output. To see errors afterward, the agent runs `lean_diagnostics` on the relevant files (or `lake build` directly via the bash tool when it needs the raw log).
:::

## Troubleshooting

**"No Lean project found"**: the file isn't inside a Lake project. Make sure a `lakefile.lean` or `lakefile.toml` exists in the file's folder or an ancestor. Create one with `lake new` / `lake init`.

**"Failed to spawn `lake env lean --server`"**: `lake` isn't on your `PATH`. Install elan and confirm `lake --version` works in a fresh shell.

**Lean shows "Needs setup" in VS Code even with the Lean 4 extension installed**: TeXRA's tools do not use the VS Code Lean 4 extension. Make sure `lake --version` works in a fresh login shell. The TeXRA service reads its `PATH` from your login shell when it starts, so after installing elan run `texra service restart` (see [the CLI guide](./texra-cli.md)) and reload the VS Code window.

**Diagnostics look stale**: if a file it imports changed, ask the agent to run `lean_file` on it, or `lean_project` with `restart_server`. A missing Mathlib cache can also cause long stalls; run `fetch_cache`.

## Next steps

- [The assistant and programs](./programs.md): full list of built-in programs, including Lean
- [Research tools](./research-tools.md): literature search, citations, and Wolfram verification
- [Multi-agent workflows](./multi-agent-workflows.md): delegating subtasks to helper agents
