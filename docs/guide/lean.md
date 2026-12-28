# Lean 4

Prove a theorem and have Lean check it. The assistant reads errors and goals, searches Mathlib, and works on the proof until Lean accepts it.

```text
Prove the two lemmas about oddSum in Proofs/Basic.lean. Keep the statements as they are.
```

<AppShot name="lean" :beats="1" :height="460" alt="A finished task: the theorem oddSum_eq_sq proved by induction, and accepted by Lean without sorry." />

## Set up Lean {#requirements}

1. Install [elan](https://leanprover-community.github.io/install/) and check that `lake --version` works in a new terminal.
2. Open a Lake project: a folder with a `lakefile.lean` or `lakefile.toml`.
3. If it uses Mathlib, run `lake exe cache get` in that folder.

**Settings → Plugins → Lean 4 Proof Assistant** shows whether TeXRA found `lake`. The plugin is on by default. TeXRA does not need the VS Code Lean 4 extension.

## Confirm a proof

The check in `prove` and `lean-simplify` covers only the files you pass. It does not compare theorem statements, and it does not see axioms in imported files or uses of `native_decide`.

Before relying on a proof, review the diff, run `lake build`, and add this after the theorem:

```lean
#print axioms my_theorem
```

`sorryAx` in the output means the proof still depends on a `sorry`.

## Lean programs

Each program runs a helper agent on the files you name; `lean-search` can also work from an instruction alone. All but `lean-search` then run a check and include its result in the answer.

| Program         | Task                                            | Check                                              |
| --------------- | ----------------------------------------------- | -------------------------------------------------- |
| `prove`         | Complete proofs in `.lean` files                | Lean diagnostics and new `axiom` declarations      |
| `lean-simplify` | Refactor `.lean` files toward Mathlib style     | The same                                           |
| `blueprint`     | Write or update a LeanBlueprint's `.tex` files  | `leanblueprint web` and `leanblueprint checkdecls` |
| `lean-search`   | Find existing lemmas and report what is missing | None                                               |

Ask for one in a conversation, or run it from a terminal, where every command and edit is approved without asking:

```bash
texra run prove --input Proofs/Basic.lean --instruction "Prove only oddSum_eq_sq"
texra run lean-search --instruction "Primes in arithmetic progressions"
```

`blueprint` needs the `leanblueprint` command (`pip install leanblueprint`) and a blueprint created with `leanblueprint new`.

If the check fails, the answer says the work is not finished and includes the messages. The program does not try again.

## Tools the assistant uses

| Tool               | What it does                                                            |
| ------------------ | ----------------------------------------------------------------------- |
| `lean_diagnostics` | Checks a file and reports errors and warnings                           |
| `lean_inspect`     | Shows the goal, expected type, or documentation at a position           |
| `lean_loogle`      | Searches Mathlib through [Loogle](https://loogle.lean-lang.org/)        |
| `lean_file`        | Reloads a file after one it imports has changed                         |
| `lean_project`     | Builds, cleans, fetches the Mathlib cache, restarts or stops the server |

`lean_project` acts on every Lake root that active tasks in this TeXRA project use. A root stays available for builds and restarts even if its server stopped or failed to start. If two projects use the same Lake root, they share its server. Stopping or restarting it affects both.

## Troubleshooting

- **"Needs setup", or no Lean tools:** TeXRA reads your login shell's `PATH` when its background service starts. After installing elan, run `texra service restart`, then choose **Re-check** in **Settings → Plugins**.
- **"No Lean project found":** neither the file's folder nor any folder above it has a `lakefile.lean` or `lakefile.toml`.
- **"No Lean project session active":** Ask the assistant to check a Lean file in this project first.
- **"Lean has not finished elaborating":** the result is partial. Ask again; if it stays slow, fetch the Mathlib cache and run `lake build`.
- **Errors look out of date:** if a file it imports has changed, ask the assistant to reload it and check again.

**Next:** read [how agents built a 227,000-line Lean library](https://arxiv.org/abs/2607.07857).
