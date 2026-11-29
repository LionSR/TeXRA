# Architecture governance

## Extension package verification

The source-package check and the VSIX resource comparison both enumerate regular
files below required resource directories. Use the repository's existing
`walkFiles` implementation for traversal. The source check owns the
non-empty-directory rule. The VSIX comparison owns sorting and byte comparison.
A second directory-existence check inside the traversal was redundant because
the caller already checks existence and file type.

The source-package gate passed on the original tree and after migration.
Temporary package fixtures exercised a missing directory, an empty directory,
a directory containing only another directory, and a nested dotfile. Only the
dotfile satisfied the non-empty requirement.

## Open work

- Trace the README and changelog paths through the extension packaging command,
  the source validator, and the VSIX validator. Verify the actual archive before
  changing path ownership or Markdown normalization.
- Review cross-package imports and existing architectural checks before selecting
  a core-module migration. Product, storage and host contracts still need review.
