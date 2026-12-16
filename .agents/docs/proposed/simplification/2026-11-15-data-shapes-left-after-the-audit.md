# The LaTeX settings status keyed two ways: open item

Date: 2026-11-15
Status: proposed
Origin: the 2026-11-15 scheduled data-structure audit, the first of its
kind. Everything else it held back has since landed; this note keeps the
one finding still open, checked against `main` at `825b3ab`. The earlier
text is in git history.

## Open

1. **The LaTeX settings status keys `installed` by dependency and `paths`
   by probed tool.** `LatexSettingsStatusSchema`
   (`packages/texra/src/shared/settingsView/settingsViewMessages.ts`).
   Which tool belongs to which dependency is `LATEX_DEPENDENCIES[dep].needs`
   (`packages/texra/src/shared/constants/latexToolchain.ts`), and the LaTeX
   tab restates it as a `pathLines` column
   (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`). Proposed:
   `dependencies: Record<LatexDependency, { installed; paths }>`, built by
   mapping over `LATEX_DEPENDENCIES`, with `pathLines` gone. It changes
   what the card shows, so three display rules need a decision first: the
   compiler card would list every supported compiler found, not `pdflatex`
   and `latexmk`; `perl` is in `needs` but deliberately shown with no path;
   and the image card shows `gm` or else `magick`, one path for two tools.
