<script setup>
import ToolStatusPanel from '../.vitepress/components/ToolStatusPanel.vue';
import TikzDepsHero from '../.vitepress/components/TikzDepsHero.vue';
import DoctorSliceHero from '../.vitepress/components/DoctorSliceHero.vue';
</script>

# LaTeX

The assistant compiles your document, compares versions with `latexdiff` and
renders figures, using the TeX distribution on your computer.

## Set up LaTeX

Install a TeX distribution for your platform:

- **Windows**: MiKTeX or TeX Live
- **macOS**: TeX Live (`brew install texlive`) or MacTeX
- **Linux**: TeX Live (`texlive-full` via your package manager)

Make sure `latexmk` (preferred) or `pdflatex` is on your `PATH`. Run `texra doctor` to check the toolchain:

<DoctorSliceHero
  :rows="[
    { state: 'pass', name: 'LaTeX latexmk', message: 'LaTeX build orchestration' },
    { state: 'pass', name: 'LaTeX pdflatex', message: 'PDFLaTeX compiler' },
    { state: 'pass', name: 'LaTeX bibtex', message: 'BibTeX bibliography processing' },
    { state: 'pass', name: 'LaTeX latexdiff', message: 'LaTeX diff generation' },
  ]"
/>

<p class="hero-caption">The LaTeX section of <code>texra doctor</code> verifies that each binary is on <code>PATH</code>. The same check applies to both extension and CLI users.</p>

**Settings → LaTeX → Dependencies** shows the same tools:

<ToolStatusPanel />

<p class="hero-caption">Detected tools show a green checkmark. Missing ones show <strong>Not found</strong> and a <strong>Setup guide</strong> link.</p>

## Compare two versions

Describe the comparison you want in chat. The assistant runs `latexdiff` (or `latexdiff-vc` against a Git
commit) in the shell and compiles the output:

```
Write the latexdiff from old.tex to new.tex into diff.tex and compile it.
```

```
Show me a latexdiff PDF of main.tex against the last commit.
```

Run a formatter (`latexindent` or `tex-fmt`) on both versions first so
consistent indentation and line breaks prevent `latexdiff` from flagging
whitespace changes.

### Edit previews

When a `.tex` file edit is pending approval, TeXRA can display it as a compiled
`latexdiff` PDF. Two settings under **Settings → LaTeX** configure this
preview:

- **Math markup in diffs** (`texra.latexdiff.mathMarkup`): how changes
  inside math environments are marked.
- **Only changed pages in diff PDFs** (`texra.latexdiff.changesOnly`): include
  only pages that contain changes.

## Render TikZ figures

The assistant copies a `tikzpicture` into a standalone document, compiles it in the shell and reads the PDF. For a model without native PDF support, reading a PDF rasterizes it with Ghostscript plus GraphicsMagick or ImageMagick. The Plugins page does not list these; **Settings → LaTeX → Dependencies** shows a **TeX Distribution** row (`pdflatex`/`latexmk`) and an **Image Processing** row (Ghostscript + GraphicsMagick/ImageMagick), each with a setup guide when it is missing. `texra doctor` reports the compiler rows (`latexmk`, `pdflatex`) but not the image tools:

<TikzDepsHero />

<p class="hero-caption">Rendering a TikZ figure requires a LaTeX compiler and, for rasterization, Ghostscript with GraphicsMagick or ImageMagick. Here <strong>Image Processing</strong> is marked <strong>Not found</strong>; select its <strong>Setup guide</strong> for installation instructions.</p>

See [TikZ figures](./tikz-figures.md) for drawing and checking them.

## With LaTeX Workshop

In VS Code, TeXRA uses the
[LaTeX Workshop](https://marketplace.visualstudio.com/items?itemName=James-Yu.latex-workshop)
extension to build and preview when it is installed.

To keep auxiliary build files (`.aux`, `.log`, `.pdf`) out of your source directory, open **Settings → LaTeX → VS Code settings** and click **Apply all** under **Recommended VS Code settings**. This sets **LaTeX Output Directory** (`latex-workshop.latex.outDir`) to `%DIR%/build/` and adds `build/` to **Explorer Auto-Reveal Exclude**. You can also set `Latex-workshop: Latex: Out Dir` to `%DIR%/build/` directly in VS Code Settings (`Ctrl+,` / `Cmd+,`).

## Without a local TeX distribution

Compile in [Overleaf](./working-with-overleaf.md) instead, and sync your files
through Git.
