# Writing

Revise a paper without losing a single equation. The assistant edits your LaTeX files, compiles them and shows you what changed.

```text
Polish section 2 of main.tex for clarity and flow. Keep every equation, label and citation as it is. Compile when you are done and show me a latexdiff against the last commit.
```

## Get the edit you want {#edit-a-draft}

- **Commit first**, so you can undo anything.
- **Say how much to change:** "proofread", "tighten the prose" or "expand the derivation of (12)".
- **Say what to keep:** macros, notation, theorem numbers.

For comments without a rewrite, ask for the [`annotate` program](./agents.md#programs).

## Compare two versions

```text
Show me a latexdiff PDF of main.tex against the last commit.
```

To see an edit before it happens, set the approval policy to **Ask**. **Open diff** shows the text, and **Preview PDF** shows the page with the changes marked.

## Draw a figure

```text
Draw a TikZ figure of the renormalization group flow described in section 3, in the style of figures/flow.tex. Compile it on its own, look at the PDF and fix any overlapping labels.
```

Choose a model that accepts images, so that it can look at the result.

## Show it an image, a PDF or a recording

Paste it, drop it on the message box, or name a file in your project. In the terminal, press `Ctrl+V` or use `--input`:

```bash
texra run --input figure.png --instruction "Write a caption for this figure."
```

To turn handwriting or a recording into LaTeX, ask for the `transcribe` program.

::: details What the model receives

- **Images** over 2000 pixels on a side are scaled down.
- **PDFs** are sent whole if the model reads them. Otherwise it gets the first 100 pages as images, which needs [Ghostscript and an image tool](#set-up-latex).
- **Audio** needs a model that accepts it.

If the model does not accept a file, the file is not sent and the model is told why. On Linux, `Ctrl+V` needs `wl-clipboard` or `xclip`.

:::

## Overleaf

Clone the project, work on it here, and push it back:

```bash
texra clone https://www.overleaf.com/project/0123456789abcdef01234567 ./paper
```

In VS Code, open an empty folder and run **TeXRA: Clone Overleaf/ShareLaTeX Project**.

You need an Overleaf plan with Git access and a [Git token](https://docs.overleaf.com/integrations-and-add-ons/git-integration-and-github-synchronization/git-integration/git-integration-authentication-tokens). TeXRA asks for the token once. If Git asks again when you push, enter it as the password.

## Set up LaTeX

- **macOS:** `brew install texlive`, or [MacTeX](https://www.tug.org/mactex/)
- **Linux:** `sudo apt-get install texlive-full`
- **Windows:** [MiKTeX](https://miktex.org/download) or [TeX Live](https://tug.org/texlive/)

Then run `texra doctor`, or open **Settings → LaTeX → Dependencies**, to see what is missing. In VS Code, also install [LaTeX Workshop](https://marketplace.visualstudio.com/items?itemName=James-Yu.latex-workshop) to view PDFs.

::: details More LaTeX settings

- **Settings → LaTeX → Compile & diff** sets how a marked PDF looks. Marking changes needs a complete document, not a section file.
- **Settings → LaTeX → VS Code settings → Apply all** keeps build files in `build/`.
- The desktop app looks for style files in the project root. To add a folder, set `texra.latex.tikzInputDirectory` to its absolute path in the [configuration file](./configuration.md).
- PDF pages and scans need Ghostscript, and GraphicsMagick or ImageMagick.

:::

**Next:** [put rules for your paper in `AGENTS.md`](./customizing.md), or [ask several agents to referee it](./agents.md).
