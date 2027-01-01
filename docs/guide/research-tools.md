# Research

Ask a question and get the evidence with the answer. The assistant searches, computes and checks with the tools on your computer.

## Check a derivation

```text
Check equation (12) numerically for N = 4 to 12 with exact diagonalization. Save the script and tell me the largest deviation.
```

## Find papers

```text
Find papers that prove area laws for gapped 1D systems. Open each arXiv abstract page and give me the title, authors, and arXiv ID.
```

Give it a starting point when you have one: an arXiv ID, a DOI, or a paper whose references to follow. Its web search is best for named topics and can miss narrow ones.

For recent work it also searches [Delphi.science](https://delphi.science), an index of this year's arXiv in mathematics, quantum physics, high-energy theory and theoretical computer science, of Lean formalizations and of AI-written papers. Delphi links each paper to what others have published about it, such as replies, reported errors and reproductions:

```text
Has anyone responded to arXiv 2610.20058, or found an error in it?
```

What the assistant searches for and opens there is sent to delphi.science, but not your name or files. To stop that, turn off **Settings → Plugins → Delphi.science**.

To discuss a paper, put the PDF in your project and choose a model that reads PDFs. For its LaTeX source, ask the assistant to download it, or run **Download arXiv Source** from the Command Palette in VS Code.

## Compute

The assistant writes and runs code with the Python, packages and programs you have installed.

For Wolfram Language, install the [Wolfram Engine](https://www.wolfram.com/engine/) and put `wolframscript` on your `PATH`. **Settings → Plugins → Wolfram Language** shows whether TeXRA found it.

## Use Zotero

```text
Find Vidal's 2007 entanglement renormalization paper in my Zotero library and add its BibTeX entry to refs.bib.
```

1. Keep Zotero running on the same computer.
2. Install [Better BibTeX](https://retorque.re/zotero-better-bibtex/) for search and export. You do not need it to add items.
3. Turn on **Enable skills for agents** under **Settings → Agents → Skills**.

New items go into the collection selected in Zotero. To name a default bibliography, set `texra.bib.defaultPath` in the [settings file](./configuration.md).

## What to check yourself {#what-is-checked}

The assistant is told to verify its work, but a model can still be wrong. Look at the evidence:

- **Citation:** open the page or Zotero entry it came from.
- **Numerics:** read the script. It covers only the cases it ran.
- **Algebra:** check the assumptions, such as signs, domains and branch cuts.
- **Lean proof:** check that the statement says what you mean, then [confirm the proof](./lean.md#confirm-a-proof).
- **Argument in words:** read it. A second model finds errors, but its agreement is not a proof.

**Next:** [put several agents on the question](./agents.md), or [prove it in Lean](./lean.md).
