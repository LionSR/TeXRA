# LaTeX diff

`latexdiff` marks differences between two versions of a LaTeX document, showing
additions in blue and deletions in red. TeXRA supports `latexdiff` in two
workflows.

## Ask the assistant

TeXRA does not have a dedicated diff panel. Describe the comparison you want in
chat, and the assistant runs `latexdiff` (or `latexdiff-vc` against a Git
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

## Edit previews

When a `.tex` file edit is pending approval, TeXRA can display it as a compiled
`latexdiff` PDF. Two settings under **Settings → LaTeX** configure this
preview:

- **Math markup in diffs** (`texra.latexdiff.mathMarkup`): how changes
  inside math environments are marked.
- **Only changed pages in diff PDFs** (`texra.latexdiff.changesOnly`): include
  only pages that contain changes.

`latexdiff` requires a local TeX distribution; see [Installation](./installation.md).

## Next steps

- [Polish a draft](./workflows/polish-a-draft.md)
- [LaTeX tools](./latex-tools.md)
