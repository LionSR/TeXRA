# Writing

Ask the assistant to edit your LaTeX files, compile them, compare versions and draw figures. It works on the files in your project with the TeX tools installed on your computer.

## Edit a draft

Name the file, the change you want and what must stay the same:

```text
Polish section 2 of main.tex for clarity and flow. Keep every equation, label
and citation as it is. Compile when you are done and show me a latexdiff
against the last commit.
```

From a script:

```bash
texra run --instruction "Proofread paper.tex: fix typos, grammar and LaTeX syntax only. Then compile it."
```

- **Commit first.** Edits go straight into your files. Inspect them with `git diff` and undo them with `git restore`.
- **Set the scope.** "Proofread", "tighten the prose" and "expand the derivation of (12)" ask for different amounts of change.
- **Say what to preserve.** Name the macros, notation, theorem numbering or sections that must not change. Put rules that always apply in [`AGENTS.md`](./customizing.md).
- **Ask for a check.** For example: "Compare the result with the original and revert anything I did not ask for."

To get comments without a rewrite, ask for the `annotate` program. See [Agents](./agents.md).

## Compare two versions

Ask for the comparison you need. The assistant runs `latexdiff` and compiles the result:

```text
Show me a latexdiff PDF of main.tex against the last commit.
```

```text
Write the latexdiff from old.tex to new.tex into diff.tex and compile it.
```

### Preview an edit before you approve it

With the approval policy set to **Ask**, each file edit waits for your answer. In VS Code and the desktop app, **Open diff** shows the text changes. For a LaTeX file, **Preview PDF** also offers:

- **Proposed version**: the edited file, compiled.
- **With changes marked (latexdiff)**: old and new text marked in one PDF. This needs a complete document, so it does not work on a section file without `\begin{document}`.

**Settings → LaTeX → Compile & diff** controls how the marked PDF looks: whether it contains only the changed pages, and how finely it marks changes in equations.

In VS Code, [LaTeX Workshop](#set-up-latex) builds and shows these PDFs. The desktop app builds them with `latexmk` and pdfLaTeX, and searches the project root for style files. To add another folder there, set `texra.latex.tikzInputDirectory` to its absolute path in the [configuration file](./configuration.md).

## Figures

The assistant can open the images and PDFs your document includes, so you can refer to them by name:

```text
Look at figures/phase-diagram.pdf and check its caption and the discussion in
section 4 against it.
```

### Draw with TikZ

Describe the figure, and name an existing one if the style should match:

```text
Draw a TikZ figure of the renormalization group flow described in section 3, in
the style of figures/flow.tex. Compile it on its own, look at the PDF and fix
any overlapping labels.
```

Choose a model that accepts images, so that it can check the rendered figure.

### Attach images, PDFs and audio

- **New task in VS Code or the desktop app:** select **Attach**, drop project files on the message box, or paste an image.
- **Later messages:** paste an image, or name a file in the project and ask the assistant to read it.
- **Terminal chat:** press `Ctrl+V` to paste an image. On Linux this needs `wl-clipboard` or `xclip`.
- **Scripts:** pass the file with `--input`:

```bash
texra run --input figure.png --instruction "Write a caption for this figure."
```

What the model receives depends on what it accepts:

| File   | Handling                                                                                                      |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| Images | Need a model with image input. Images over 2000 pixels on a side are scaled down (`texra.maxImageDimension`). |
| PDFs   | Sent whole if the model reads PDFs. Otherwise a model with image input gets the first 100 pages as images.    |
| Audio  | Needs a model with audio input. The accepted formats depend on the provider.                                  |

If the model does not accept a file, the file is not sent and the model is told why. Turning PDF pages into images needs [Ghostscript and an image tool](#set-up-latex).

To turn handwriting, scans or a recording into a LaTeX file, ask for the `transcribe` program.

## Overleaf

Clone the project with Git, work on it locally, and push your commits back. You need Git, an Overleaf plan that includes Git access, and a [Git authentication token](https://docs.overleaf.com/integrations-and-add-ons/git-integration-and-github-synchronization/git-integration/git-integration-authentication-tokens), which starts with `olp_`.

In a terminal, pass the project URL or its 24-character ID and an empty or new folder:

```bash
texra clone https://www.overleaf.com/project/0123456789abcdef01234567 ./paper
```

In VS Code, open an empty folder and run **TeXRA: Clone Overleaf/ShareLaTeX Project** from the Command Palette.

TeXRA asks for the token once and saves it for later clones. It also offers the token to your Git credential helper. If you have none, Git asks when you pull or push: enter the token as the password. Self-hosted ShareLaTeX URLs work too.

When your edits are ready, commit them, pull your coauthors' changes, then push:

```bash
git add main.tex
git commit -m "Tighten the methods section"
git pull
git push
```

## Set up LaTeX

Install a TeX distribution:

- **macOS:** `brew install texlive`, or [MacTeX](https://www.tug.org/mactex/)
- **Linux:** `sudo apt-get install texlive-full`, or your distribution's TeX Live package
- **Windows:** [MiKTeX](https://miktex.org/download) or [TeX Live](https://tug.org/texlive/)

Then check that TeXRA finds `latexmk`, a compiler and `latexdiff`:

```bash
texra doctor
```

**Settings → LaTeX → Dependencies** runs a similar check and shows how to install what is missing. It also covers **Image Processing**: Ghostscript with either GraphicsMagick or ImageMagick.

In VS Code, install [LaTeX Workshop](https://marketplace.visualstudio.com/items?itemName=James-Yu.latex-workshop) to build and view PDFs, including the edit previews. To keep build files in a `build/` folder, select **Apply all** under **Settings → LaTeX → VS Code settings**.

Without a local TeX distribution, you can still edit here and compile in [Overleaf](#overleaf).
