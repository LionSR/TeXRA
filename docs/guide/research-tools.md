# Research

Ask in a conversation: find a paper, check an integral, run a simulation. The assistant picks the tools.

## Find papers

```
Find papers that prove area laws for gapped 1D systems. Open each arXiv
abstract page and give me the title, authors, and arXiv ID.
```

- `web_search` queries DuckDuckGo Instant Answers. It works best for named topics and often returns nothing for a narrow research question.
- `web_fetch` opens a public URL and returns its text. It reads web pages and text files, not PDFs.

There is no dedicated literature database, so give a starting point when you have one: an arXiv ID, a DOI, or a paper whose references to follow. To discuss a PDF, put it in the project and choose a model that accepts PDFs.

In VS Code, **Download arXiv Source** in the Command Palette unpacks a paper's LaTeX source into `References/` or the project root. Elsewhere, ask the assistant to download it with a shell command.

## Use Zotero

The assistant can search your library, export BibTeX or BibLaTeX, and add items.

1. Keep Zotero running on the same machine as TeXRA.
2. Install [Better BibTeX](https://retorque.re/zotero-better-bibtex/) for search and export. Adding items works without it.
3. Turn on **Enable skills for agents** under **Settings → Agents → Skills**. It is off by default, and the Zotero instructions are a skill.

```
Find Vidal's 2007 entanglement renormalization paper in my Zotero library and
add its BibTeX entry to refs.bib.
```

New items go into the collection selected in the Zotero window. To name a default bibliography for the assistant, set `texra.bib.defaultPath` in [`.texra/config.json`](./configuration.md).

## Compute

The assistant writes and runs code in your shell, with the Python, packages, and other programs installed on your machine.

```
Check equation (12) numerically for N = 4 to 12 with exact diagonalization.
Save the script and tell me the largest deviation.
```

For Wolfram Language, install the [Wolfram Engine](https://www.wolfram.com/engine/) and put `wolframscript` on your `PATH`. **Settings → Plugins → Wolfram Language** shows whether TeXRA found it. For formal proofs, see [Lean 4](./lean.md).

## What is checked

The assistant is told to verify derivations independently, test limiting cases, and check citations against real metadata. These are instructions to a model, not guarantees. Review the evidence yourself:

- **Citation:** open the page or Zotero entry it came from. TeXRA does not validate references.
- **Numerical check:** read the script and its output. It covers only the cases that were run.
- **Symbolic result:** check the assumptions in the code, such as signs, domains, and branch cuts.
- **Lean proof:** check that the formal statement says what you mean, and [confirm the proof](./lean.md#confirm-a-proof).
- **Prose argument:** read it. A second model can find errors, but its agreement is not a proof.
