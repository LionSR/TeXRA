# Working with TikZ figures

<script setup>
import TikzTroubleshootCards from '../.vitepress/components/TikzTroubleshootCards.vue';
</script>

[TikZ](https://github.com/pgf-tikz/pgf) is a LaTeX package for creating vector graphics programmatically, commonly used for academic diagrams, plots, and technical illustrations. TeXRA assists with writing, compiling, and visually verifying TikZ figures directly in your project.

In addition to a Command Palette command for compiling existing figures, TeXRA's assistant can write TikZ code, compile it, and visually inspect the rendered PDF.

::: tip General media handling
For other figure types (standard images, PDFs) and media selection in the UI, see the [Working with figures](./working-with-figures.md) guide.
:::

## <wa-icon library="texra" name="sparkle"></wa-icon> Generating TikZ with the assistant

The assistant can create new TikZ figures from a description, refine existing diagrams, fix compilation errors, and inspect the rendered PDF iteratively until layout issues are resolved:

<ToolCallPanel
  title="assistant"
  icon="sparkle"
  caption="drawing a TikZ figure · iterating · this run"
  :calls="[
    { state: 'done', verb: 'write_file', target: 'figures/ml-pipeline.tex', effect: 'Writes a first draft of the flowchart' },
    { state: 'done', verb: 'bash', target: 'latexmk ml-pipeline.tex', effect: 'pdflatex OK → renders the standalone PDF' },
    { state: 'done', verb: 'read_file', target: 'ml-pipeline.pdf', effect: 'Detects overlapping nodes and a misaligned arrow' },
    { state: 'active', verb: 'edit_file', target: 'figures/ml-pipeline.tex', effect: 'Adjusts node spacing and arrow anchors, then recompiles' },
  ]"
/>

<p class="hero-caption">The assistant writes the TikZ code, compiles it, inspects the rendered PDF, and iteratively edits the code to fix visual issues rather than stopping after a single pass.</p>

![TikZ Figure Example](/images/tikz-figure-example.png)

### Creating new figures

1. Open a new task in the TeXRA panel.
2. Pick a vision-capable model (<wa-icon library="texra" name="robot"></wa-icon>). `anthropic/claude-sonnet-5-5`, `anthropic/claude-opus-5-5`, `openai/gpt-6.2-sol`, and `google/gemini-4-neon` are good choices for complex drawings.
3. Describe the figure you want in detail.
4. Select **Start task** (<wa-icon library="texra" name="arrow-up"></wa-icon>).

From the CLI, you can run the same generation, compilation, and visual
verification workflow headlessly with `texra run`:

```bash
texra run --input figures.tex \
  --instruction "Create a TikZ flowchart of the ML pipeline in Section 2."
```

**Example instruction:**

```
Create a TikZ figure showing a flowchart of the machine learning pipeline
described in Section 2. Include the following steps: data collection,
preprocessing, feature extraction, model training, and evaluation.
Connect the steps with arrows and add appropriate labels.
```

### Enhancing existing figures

1. Open a new task in the TeXRA panel.
2. Describe the changes you want and specify the file containing the TikZ code; the assistant reads it with its file tools.
3. Select **Start task** (<wa-icon library="texra" name="arrow-up"></wa-icon>).

**Example instruction:**

```
Enhance the existing TikZ figure to add color coding for different components.
Use blue for input components, green for processing steps, and red for output.
Add a legend explaining the color scheme and improve the layout for better readability.
```

## <wa-icon library="texra" name="file-submodule"></wa-icon> TikZ extraction

TeXRA can extract TikZ figures from your LaTeX source for standalone compilation.

### Compile from the Command Palette

You can also extract and compile TikZ figures manually from the Command Palette:

1. Open a LaTeX file containing TikZ figures.
2. Open the Command Palette (`Ctrl+Shift+P` / `Cmd+Shift+P`).
3. Run **TeXRA: Compile TikZ Figures from Current File**.

This wraps each TikZ figure in a standalone file, compiles it to PDF with `pdflatex`, and lets you open the result. Missing system dependencies show <wa-icon library="texra" name="warning"></wa-icon> on **Settings → LaTeX** (<wa-icon library="texra" name="file-code"></wa-icon>).

### In a chat

The assistant does not have a dedicated extraction tool. To inspect a TikZ figure, it copies the `tikzpicture` environment into a standalone document, compiles it in the shell, and opens the PDF with `read_file` to attach it for a multimodal model. Request this directly in chat (for example, "render the second diagram and check the labels").

## <wa-icon library="texra" name="settings-gear"></wa-icon> Customizing TikZ processing

Several configuration keys control how TeXRA processes TikZ figures. Because they are not exposed in the Settings UI, add them as flat `texra.*` keys in `<project>/.texra/config.json` (project-specific) or `~/.texra/v1/global-storage/config.json` (user-wide). All three hosts read these files; TeXRA does not read VS Code settings.

### TikZ template

The standalone document structure TeXRA uses for each extracted figure:

```json
"texra.latex.tikzTemplate": "\\documentclass[tikz,border=10pt]{standalone}\n\\usepackage{tikz}\n\\usepackage{pgfplots}\n\\usetikzlibrary{positioning}\n\\usetikzlibrary{patterns}\n\\usetikzlibrary{arrows.meta, shapes.geometric, matrix, calc, decorations.pathreplacing}\n\\usetikzlibrary{shapes, arrows}\n\n\\begin{document}\n{{ tikzpicture }}\n\\end{document}"
```

Customize this template to include additional packages or settings your figures need. Each `{{ tikzpicture }}` is replaced by the figure; everything else is copied as written, so macro definitions such as `\newcommand{\vect}[1]{\mathbf{#1}}` work in the preamble.

### TikZ input directory

If your TikZ figures depend on custom styles or macros, specify an input directory:

```json
"texra.latex.tikzInputDirectory": "/path/to/tikz/inputs"
```

The directory is added to the LaTeX search path for every LaTeX compile TeXRA runs: figures, and the PDF previews of an edit awaiting approval.

### Including project root in `TEXINPUTS`

By default TeXRA adds your project root to `TEXINPUTS` for every LaTeX compile it runs, figures and edit previews alike:

```json
"texra.latex.includeWorkspaceInTexinputs": true
```

This helps LaTeX locate packages and styles stored elsewhere in the project.

## <wa-icon library="texra" name="library"></wa-icon> Figure libraries

Agents with tools can reuse existing figures as references when creating new ones.

### Using reference figures

1. Specify the files containing the reference TikZ figures in your prompt; the assistant reads them with its file tools.
2. Specify which elements (such as styles, macros, or layout) to reuse.
3. Ask the assistant to adopt similar styles or approaches.

**Example instruction:**

```
Create a TikZ diagram of a neural network architecture similar to the one in
the reference file, but add an attention mechanism between the encoder and decoder.
Maintain the same visual style and color scheme as the reference figure.
```

## <wa-icon library="texra" name="debug"></wa-icon> Troubleshooting TikZ issues

When a figure does not build, find the matching failure mode and work through its checks.

<TikzTroubleshootCards />

<p class="hero-caption">Common TikZ compilation failure modes and their fixes.</p>

## <wa-icon library="texra" name="lightbulb"></wa-icon> Tips

- **Reference an existing figure**: Name an existing `.tex` figure in your prompt when you want a new diagram to match its node styles, arrow tips, and color palette.
- **Cache slow figures**: For documents with many complex `tikzpicture` environments, enable PGF's `external` library so unchanged figures are not recompiled on every build.

## Next steps

- [LaTeX Diff](./latex-diff.md): compare document versions including figures
- [LaTeX Tools](./latex-tools.md): the full set of LaTeX tools TeXRA integrates with
- [Best practices](./best-practices.md): general tips for working with TeXRA
