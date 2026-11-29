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

## Published declaration dependencies

Both SDK builds run the harness artifact validator. Its shared specifier matcher
now drives the internal-alias, provider and undeclared-dependency checks in one
pass over the declarations that ship. The validator previously rebuilt two
import patterns and reread the declaration graph for every public entry. It now
reports the offending declaration path and import. A side-effect-only provider
import is also rejected.

Negative fixtures covered a bare provider import, a scoped provider subpath, an
internal alias, and an unrelated package with the same name prefix. This closes
item 2 of the November 29 consolidation audit.

## Extension documents

The build and both package validators now read the archive names and canonical
sources of the Marketplace README and changelog from the same table. The
source validator catches a missing root changelog even when staging still
holds an older copy. The actual VSIX passed the content verifier before and
after migration, including the Markdown links rewritten by vsce.

## Package dependency review

A TypeScript resolution scan of 1,171 tracked TS and TSX source files found
15 directed edges between packages and no package-level cycle among those
edges. The scan covered imports resolved into workspace packages under the
root compiler options. It did not cover stylesheet imports or intra-package
cycles. One edge was the standalone trace viewer importing document styles
from the desktop renderer. Its stylesheet also imported the desktop palette.

## Standalone document styles

The shared UI toolkit owns the standalone palette, document stylesheet
installation and Monaco styles used by desktop, the design harness and the
trace viewer. All three entry points import the same module. The desktop
boundary rule now also applies to TypeScript imports in the trace viewer.
A negative lint fixture confirmed that an import from the desktop renderer
fails. All three frontend bundles build, and the exported page's inline CSS
is byte-identical to the baseline.

## Open work

- The harness layer guide documents an agent/tools cycle. Identify individual
  runtime and type-only edges before selecting a migration.
