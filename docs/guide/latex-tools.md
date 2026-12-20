<script setup>
import ToolStatusPanel from '../.vitepress/components/ToolStatusPanel.vue';
import TikzDepsHero from '../.vitepress/components/TikzDepsHero.vue';
import DoctorSliceHero from '../.vitepress/components/DoctorSliceHero.vue';
</script>

# LaTeX tools

TeXRA uses a dedicated command-line utility (`latexdiff`) and built-in extractors to compute diffs and read figures instead of performing those operations with a language model.

## Overview

| Task                                                                      | Underlying tool |
| ------------------------------------------------------------------------- | --------------- |
| <wa-icon library="texra" name="diff-single"></wa-icon> Version comparison | `latexdiff`     |
| <wa-icon library="texra" name="file-media"></wa-icon> Figure extraction   | Built-in        |
| <wa-icon library="texra" name="symbol-operator"></wa-icon> Symbolic math  | `wolframscript` |

All are configured from **Settings → Plugins** (<wa-icon library="texra" name="cube"></wa-icon>) or **Settings → LaTeX** (<wa-icon library="texra" name="file-code"></wa-icon>), where each tool shows its status.

<ToolStatusPanel />

<p class="hero-caption">In Settings → LaTeX → Dependencies, detected tools display a green checkmark, while missing tools display a <strong>Not found</strong> badge and a <strong>Setup guide</strong> link. In Settings → Plugins, plugins display either <strong>Ready</strong> or <strong>Needs setup</strong>, along with an <strong>Install in terminal</strong> or <strong>Open install page</strong> button when available.</p>

You can check the same toolchain status from the terminal with `texra doctor`:

<DoctorSliceHero
  :rows="[
    { state: 'pass', name: 'LaTeX latexmk', message: 'LaTeX build orchestration' },
    {
      state: 'warn',
      name: 'LaTeX latexdiff',
      message: 'latexdiff was not found on PATH.',
      hint: 'Install latexdiff: sudo apt-get install -y latexdiff (requires Perl).',
    },
  ]"
/>

## <wa-icon library="texra" name="diff-single"></wa-icon> Version comparison with `latexdiff`

`latexdiff` produces a compiled PDF comparing two versions of a `.tex` document, with additions underlined in blue and deletions struck through in red. TeXRA displays a `latexdiff` preview for pending `.tex` edits, and the assistant runs `latexdiff` in the shell when you request a comparison against another file or a Git commit. See the [LaTeX Diff guide](./latex-diff.md) for both.

## <wa-icon library="texra" name="file-media"></wa-icon> Figure extraction

TeXRA extracts figures from your LaTeX source so vision-capable models can inspect them.

### Standard figures

An agent opens a figure file with `read_file`, which returns it as an attachment. See the [figures guide](./working-with-figures.md).

### TikZ figures

The assistant copies a `tikzpicture` into a standalone document, compiles it in the shell and reads the PDF. For a model without native PDF support, reading a PDF rasterizes it with Ghostscript plus GraphicsMagick or ImageMagick. The Plugins page does not list these; **Settings → LaTeX → Dependencies** shows a **TeX Distribution** row (`pdflatex`/`latexmk`) and an **Image Processing** row (Ghostscript + GraphicsMagick/ImageMagick), each with a setup guide when it is missing. `texra doctor` reports the compiler rows (`latexmk`, `pdflatex`) but not the image tools:

<TikzDepsHero />

<p class="hero-caption">Rendering a TikZ figure requires a LaTeX compiler and, for rasterization, Ghostscript with GraphicsMagick or ImageMagick. Here <strong>Image Processing</strong> is marked <strong>Not found</strong>; select its <strong>Setup guide</strong> for installation instructions.</p>

See the [TikZ figures guide](./tikz-figures.md) for workflows and the [installation guide](./installation.md) for dependency setup.

## <wa-icon library="texra" name="symbol-operator"></wa-icon> Symbolic math with Wolfram

Agents run Wolfram Language code through `wolframscript` in the shell (`wolframscript -code '...'` or `wolframscript -file`) to verify calculations or perform symbolic algebra. It is not LaTeX-specific, but it is useful for validating mathematical content in papers and derivations.

The **Wolfram Language** switch under **Settings → Plugins** (<wa-icon library="texra" name="cube"></wa-icon>) starts on. It requires a local [Wolfram Engine](https://www.wolfram.com/engine/) installation. Turn the switch off and the assistant is no longer told to run `wolframscript`.

For compile and diff settings, see the [configuration guide](./configuration.md).

## Next steps

- [TikZ figures](./tikz-figures.md): advanced TikZ workflows
- [LaTeX Diff](./latex-diff.md): version comparison in detail
- [Research tools](./research-tools.md): Zotero and web search
- [Agent integrations](./agent-integrations.md): configuring the Codex and Claude Code integrations
