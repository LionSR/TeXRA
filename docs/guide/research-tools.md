# Research tools

<script setup>
import SearchResultsHero from '../.vitepress/components/SearchResultsHero.vue';
import CliSearchChatHero from '../.vitepress/components/CliSearchChatHero.vue';
</script>

TeXRA's assistant integrates with arXiv, Zotero, DuckDuckGo, WolframScript, and Lean 4 so you can search literature, manage BibTeX references, and verify symbolic or formal mathematics from your workspace.

<wa-callout variant="brand">
  <wa-icon slot="icon" library="texra" name="shield"></wa-icon>
  Citation lookups query <strong>arXiv</strong> directly or search your local <strong>Zotero</strong> library rather than generating references from model memory.
</wa-callout>

## What you can do

### <wa-icon library="texra" name="mortar-board"></wa-icon> Find papers

Ask the assistant to find papers. It searches **arXiv** through arXiv's public API, the web, and your Zotero library:

```
Find recent papers on transformer architectures for document understanding.
Focus on work from 2023-2024 that handles mathematical equations.
```

<SearchResultsHero />

<p class="hero-caption">Example search results: each preprint entry displays its title, authors, and an arXiv source tag returned directly by the lookup.</p>

The same search streams in a terminal, with each lookup shown as a tool call:

<CliSearchChatHero />

<p class="hero-caption">A search in <code>texra chat</code>: each lookup appears as a tool-call row with results streaming beneath it.</p>

### <wa-icon library="texra" name="cloud-download"></wa-icon> Download paper sources

For deeper analysis, ask to download the LaTeX source of a paper:

```
Download the source files for arxiv:2401.12345 so I can see how they made their figures.
```

The assistant fetches the source archive from arXiv with a shell command and unpacks it under `References/<paper id>/` in your workspace.

### <wa-icon library="texra" name="globe"></wa-icon> Search the web

For documentation, project pages, or general information:

```
Find the official PyTorch documentation for attention mechanisms.
```

The `web_search` tool queries the DuckDuckGo Instant Answers API rather than a model provider's hosted search. `web_fetch` retrieves a specific URL and returns the page as plain text.

### <wa-icon library="texra" name="book"></wa-icon> Manage references with Zotero

If you use [Zotero](https://www.zotero.org/) with the [Better BibTeX](https://retorque.re/zotero-better-bibtex/) plugin, TeXRA can search, export, and add items to your library. Using shell commands documented in the bundled `zotero` skill, the assistant connects to Zotero's local server on port 23119; keep Zotero running while using these features and ensure skills are enabled (see below).

```
Search my Zotero library for papers on attention mechanisms.
```

```
Export the selected Zotero items as a .bib file for my project.
```

```
Add this arXiv paper to my Zotero library.
```

Each request to Zotero is a `bash` call you approve like any other shell command.

::: tip Turn skills on
Instructions for querying arXiv and Zotero are provided by two bundled skills, `arxiv` and `zotero`. The assistant loads them only when **Enable skills for agents** is enabled (**Settings → Agents → Skills**, or `texra.skills.enabled`).
:::

::: tip Default bibliography path
Configure your project's main `.bib` file path using `texra.bib.defaultPath` in `.texra/config.json`. TeXRA includes this path in the assistant's context so it can search the file directly with `grep` or `read_file`.
:::

### <wa-icon library="texra" name="symbol-operator"></wa-icon> Verify math with Wolfram

The assistant executes Wolfram Language code via `wolframscript` in the shell (`wolframscript -code '...'` or `wolframscript -file`) to verify symbolic algebra, integrals, or limits. This requires a local [Wolfram Engine](https://www.wolfram.com/engine/); check its status on the **Wolfram Language** row under **Settings → Plugins** (<wa-icon library="texra" name="cube"></wa-icon>).

### <wa-icon library="texra" name="beaker"></wa-icon> Formalize proofs in Lean 4

The assistant formalizes mathematical statements and proofs directly in Lean 4. It searches Mathlib lemmas using Loogle, inspects live proof states and tactic goals, reads compiler diagnostics, and iterates on tactic scripts until the theorem compiles without `sorry`. See the [Lean 4 proofs guide](./lean.md) for full details.

## Programs

You can request literature searches, `wolframscript` derivations, manuscript
audits, or research problem-solving directly in chat. For Lean 4, the `prove`
program completes proofs and reports any remaining compiler errors or `sorry`
placeholders.

See [The assistant and programs](./programs.md) for the full list.

## Next steps

- [Lean 4 proofs](./lean.md): formalize proofs, inspect goal states, and search Mathlib
- [LaTeX tools](./latex-tools.md): formatting, diffs, document statistics, figures, bibliography
- [Agent integrations](./agent-integrations.md): delegate long-running code tasks to Codex or Claude Code, monitor GitHub activity
- [Working with figures](./working-with-figures.md): pass figures and PDFs to vision models
