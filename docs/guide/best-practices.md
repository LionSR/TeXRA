<script setup>
import StagedWorkflowHero from '../.vitepress/components/StagedWorkflowHero.vue';
import QaChecklistCard from '../.vitepress/components/QaChecklistCard.vue';
import ModelTierMatrixCard from '../.vitepress/components/ModelTierMatrixCard.vue';
</script>

# Best practices

## Effective prompting

Specific instructions reduce ambiguity so the model focuses on your intended changes rather than inferring scope or style.

### Name the target sections and goal

Instead of `"Make this better"`, specify the section and what to tighten:

> Tighten the methodology section (`\section{Variational Ansatz}`): remove hedging and redundant transition phrases, and keep every symbol definition anchored before its first use.

### State what to preserve

Explicitly protect macros, labels, theorem numbering, and settled sections:

> Revise the introduction and discussion for clarity. Preserve all `\cite{}` keys, equation environments, `\label{}` tags, and custom macros. Do not modify the results section.

### Separate content derivations from prose polishing

Finalize derivations, proofs, and literature references first (using the assistant or the `prove` program). Once the technical claims and equations are complete, ask the assistant to edit and proofread the `.tex` file.

## Model selection

Match model capability to task complexity to avoid unnecessary cost on simple tasks and lower-quality output on complex ones.

<ModelTierMatrixCard />

<p class="hero-caption">Find the row that matches your task, then pick one of the recommended model references.</p>

See the [AI models guide](./models.md) for detailed comparisons.

## Project and LaTeX organization

```
project/
├── AGENTS.md
├── main.tex
├── chapters/
├── figures/
├── refs.bib
└── .texra/
```

- **Keep an `AGENTS.md` at the workspace root**: record project-wide notation conventions, custom macros, compilation commands, and forbidden edits so every conversation inherits them automatically.
- **Give a program only the files it needs**: the target `.tex` file as input and shared preamble or `.bib` files as context.
- **Format before running `latexdiff`**: run `latexindent` or `tex-fmt` before comparing revisions so line-wrapping differences do not obscure prose edits.
- **Commit before a large change**: tasks edit your files in place, so committing first lets you revert changes with Git.

## Workflow integration

### Staged approach

A typical project consists of five stages, each matched to specific programs or the assistant:

<StagedWorkflowHero />

<p class="hero-caption">The five project stages from research to finalization and the programs or assistant workflows suited to each stage.</p>

### Quality assurance

Review AI-generated content after every run, using the same checks each time:

<QaChecklistCard />

<p class="hero-caption">Reviewing the output after each run catches errors that automated checks do not detect.</p>

Use [LaTeX Diff](./latex-diff.md) to visualize changes between versions.

## Next steps

- [Configuration](/guide/configuration): configure TeXRA
- [Customizing TeXRA](/guide/customizing): project instructions, skills, plugins, and custom programs
