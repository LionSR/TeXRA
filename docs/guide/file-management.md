# File management

This guide explains how TeXRA organizes input files, read-only context, media attachments, and run-storage outputs.

## File categories

TeXRA groups files into three categories:

<FeatureCards
  min="220px"
  :cards="[
    {
      icon: 'file-code',
      title: 'Input',
      tag: 'Read + edit',
      tagVariant: 'success',
      desc: 'Primary documents a program reads and rewrites.',
      chips: [
        { text: '.tex', variant: 'accent' },
        { text: '.txt', variant: 'accent' },
        { text: '.md', variant: 'accent' },
      ],
    },
    {
      icon: 'book',
      title: 'Context',
      tag: 'Read-only',
      tagVariant: 'info',
      desc: 'Reference material a program reads but does not modify.',
      chips: [
        { text: '.bib', variant: 'info' },
        { text: '.bbl', variant: 'info' },
        { text: '.sty', variant: 'info' },
        { text: '.cls', variant: 'info' },
        { text: 'reference papers', variant: 'neutral' },
      ],
    },
    {
      icon: 'video',
      title: 'Media',
      tag: 'Visual / audio',
      tagVariant: 'neutral',
      desc: 'Figures and recordings passed to vision and audio models.',
      chips: [
        { text: 'images', variant: 'neutral' },
        { text: 'PDF figures', variant: 'neutral' },
        { text: 'audio', variant: 'neutral' },
      ],
    },
  ]"
/>

<p class="hero-caption">The three file categories: Input files are read and edited, Context files are read-only, and Media includes visual and audio files.</p>

Input and Context apply to [program](./programs.md) runs, specifying which files a program edits and which it reads as reference. In a chat, the assistant reads project files directly with its tools, so chats only accept Media attachments.

See the [Working with figures](./working-with-figures.md) guide for supported media formats and automatic figure extraction.

### Pasting images from the clipboard

Paste an image (`Ctrl/Cmd+V`) into the instruction box to save it to workspace storage as `[pasted_<timestamp>_<rand>.ext]` and add it to the **Media** list automatically. If the selected model does not support vision, TeXRA warns you before running. Pasted images are cleaned up after 3 days.

## File selection interface

When an agent proposes a program run, the proposal card lists the files it chose. Select **Edit** on the card to change them: the launch form opens with a **Documents and attachments** section for each file category (Input <wa-icon library="texra" name="file-code"></wa-icon>, Context <wa-icon library="texra" name="book"></wa-icon>, Media <wa-icon library="texra" name="video"></wa-icon>):

<FileSelectHero />

<p class="hero-caption">Each category displays an ordered list of files with three actions in the header.</p>

### File list controls

Each category (Input, Context, and Media) contains an ordered list of files. The header has three buttons:

- **Add opened files** (<wa-icon library="texra" name="folder-open"></wa-icon>): Append every editor tab whose extension matches the category to the list.
- **Clear all files** (<wa-icon library="texra" name="trash"></wa-icon>): Empty the list.
- **Add files** (<wa-icon library="texra" name="plus"></wa-icon>): Open a file picker to append files.

You can also **drag and drop files** from the OS file manager (or from VS Code's Explorer) onto a category to add them.

Inside the list:

- Each file row has a small trash icon to remove that file.
- Drag a row to reorder files. Input files are sent to the program in this order.

All categories use this list interface; to work with a single file, add only that file to the list.

### Output files

A program edits its input files in place. `transcribe` writes a new file—`transcript.tex` by default, or the filename specified in your instruction.

## File path handling

TeXRA handles file paths as follows:

### Relative vs. absolute paths

- **Display**: Files are displayed with paths relative to the workspace root
- **Processing**: TeXRA resolves paths to their absolute form when needed
- **Output**: A task writes its changes to the files in your project.

### File discovery rules

TeXRA uses built-in file extensions and exclusions when discovering inputs,
context, edited files, and media. See the [file discovery section of the configuration guide](./configuration.md#file-discovery).

## Run storage

Each run creates a directory under TeXRA's workspace storage directory:

```text
executions/<executionId>/
```

This directory stores run-specific artifacts: pasted images, tool-edit
previews, and (when `texra.debug.saveModelIO` is enabled) debug JSON files. Use
<wa-icon library="texra" name="folder-open"></wa-icon> **Open task folder**
in the Tasks view to inspect it, or run `texra history show <id>` in the
terminal. The documents a task edits remain in your project directory.

## Working with LaTeX projects

For LaTeX projects with many files and dependencies:

### LaTeX directory structure

TeXRA works well with standard LaTeX project structures:

```
project/
├── main.tex            # Main document
├── chapters/           # Chapter files
│   ├── intro.tex       # Introduction
│   └── methodology.tex # Methodology
├── figures/            # Figure directory
│   ├── diagram.pdf     # Figure file
│   └── graph.png       # Another figure
└── bibliography.bib    # Bibliography
```

### LaTeX Workshop integration

If a LaTeX workspace does not have the
[LaTeX Workshop](https://marketplace.visualstudio.com/items?itemName=James-Yu.latex-workshop)
extension installed, TeXRA offers to install it. TeXRA does not rewrite editor
or LaTeX Workshop preferences during startup. Use TeXRA's LaTeX settings page
to inspect and apply the available workspace recommendations explicitly.

## Cross-computer syncing

If you work on several computers, you can sync the **History** folder (which stores packed document versions) via a cloud storage folder using a symlink:

```bash
ln -s /path/to/Dropbox/texra-projects/ProjectName/History /path/to/local/ProjectName/History
```

## Next steps

- [Research tools](/guide/research-tools): how TeXRA uses external tools
- [LaTeX Diff](/guide/latex-tools#compare-two-versions): how to compare document versions
