# Public SDK signatures an embedder would trip on: open items

Date: 2026-12-03
Status: proposed
Origin: a one-off sweep on 2026-12-03 of the public signatures in
`config/api-reports/`. Its other items landed, were refused
(`.agents/docs/refuted-candidates.json`, the `SDK-` entries) or wait on the
owner (`owner-decisions.md`).

## Open

1. **`JsonStore.open` and `JsonStore.set` fail with an error a caller cannot
   name.** Both declare `Error`
   (`packages/harness/src/platform/defaults/jsonStore.ts`), where the only
   failure is the file-local tagged error `JsonFileFailed`. Export it from
   `./node` (`packages/harness/src/node.ts`), name it on both and drop the
   comment that keeps it off the surface. `ConfigStore.set` stays `Error`:
   the JSON store and the memory store both implement that port. Waits only
   on #15750, which rewrites `node.ts` and its API report.
