# Design notes

`.agents/docs/{proposed,implemented}/{class}/yyyy-mm-dd-topic.md`

- **`proposed/`** holds open work. Nothing in it is decided.
- **`implemented/`** holds the
  [rulings ledger](./implemented/architecture/2026-08-01-architecture-rulings-ledger.md)
  alone. When a note lands, put the rulings worth keeping in the ledger, what
  the code does in the code or the nearest `AGENTS.md`, and delete the note. Git
  keeps it: cite it as `<commit>:<path>`.
- **`evidence/`** holds measurements a live file cites.
- **[`INDEX.md`](./INDEX.md)** is the one index.
- **[`refuted-candidates.json`](./refuted-candidates.json)** holds refactors
  tried and refused.

The classes are `feature`, `bug-fix`, `simplification`, `architecture`,
`process` and `testing`. Every note has a `Status:` line under its title, or a
`status:` key in its frontmatter; `scripts/check-proposal-status.mjs` fails a
proposed note that says it is done.
