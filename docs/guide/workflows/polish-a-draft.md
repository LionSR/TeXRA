# Polish a draft

Once the technical content is complete, you can ask the assistant to revise a
LaTeX draft for clarity while preserving equations, citations, and document
structure. There is no dedicated polish program; run this workflow directly in
chat with the assistant.

## Example prompts

In the TeXRA panel or `texra` in a terminal:

```
Polish section 2 of main.tex for clarity and flow. Keep every equation, label and citation as it is. Compile when you are done and show me a latexdiff against the version in git.
```

From a script or CI:

```bash
texra run --instruction "Proofread paper.tex: fix typos, grammar and LaTeX syntax only. Compile it with latexmk."
```

The assistant edits the file in place with its file tools, compiles it with
`latexmk`, and runs `latexdiff` when you request a marked-up PDF. TeXRA shows a
preview and requests approval for each edit according to your
[approval policy](../configuration.md).

## Getting a careful result

- **Name the section and the goal.** Instead of "make this better", write
  "tighten the methodology section: remove hedging and redundant transitions".
- **Say what to preserve.** Name the macros, labels, theorem numbering and
  sections that must not change. Put lasting rules in
  [`AGENTS.md`](../customizing.md).
- **Finish the mathematics first.** Edit the prose once the claims and equations
  are settled.
- **Commit first.** Edits are written directly to your files; use `git diff` to
  inspect them and `git checkout` to revert them.
- **Specify the scope of edits.** "Proofread" limits changes to wording and
  formatting; "polish" allows rewriting sentences and paragraphs; "expand the
  derivation of (12)" adds new content.
- **Request a verification pass.** Adding "Then review your changes against the
  original and revert any unrequested edits" prompts the assistant to verify its
  changes, or to delegate that check to a separate helper agent if you ask for
  one.
- **Request multiple options.** Adding "Try this three ways in separate copies
  and keep the best" instructs the assistant to generate three revisions in
  separate copies and apply only the selected one.

## See also

- [The assistant and programs](../programs.md): `annotate` reviews a draft
  without rewriting it
- [LaTeX](../latex-tools.md#compare-two-versions): generating and previewing `latexdiff` PDFs
