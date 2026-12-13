# Natives: what the 2026-12-13 sweep checked and left

Date: 2026-12-13

Status: proposed

Origin: the Sunday sweep for hand-written code that a Node built-in, an
Effect 4 module or service, or a dependency a package already has covers.
Three scans ran over `packages/{harness,llm,texra,cli,desktop,extension}/src`
outside the UI kit: Node and ES2024 built-ins, Effect 4 modules, and each
package's own dependencies. Like the 2026-12-06 and 2026-11-29 runs, they
found the class near-exhausted; what they found landed in the PR that adds
this note.

## Landed

- Recorded run paths are listed through the `FileSystem` service
  (`listRunWorkspaceFiles`), and `entryTypeOf` / `entryMetadataAt`, a copy
  of platform-node's own `lstat` / `stat`, are gone from `fsDurability.ts`.
- The store directory is made and resolved through the `FileSystem` the
  store layers already require (`storeFile`), and the service's run and
  socket directories are checked with the `FileSystem` their caller holds
  (`prepareServiceDirectories`).
- `RunInbox.onClosed`, read by nothing, and `SessionInbox.onClosed`, read
  only by the inbox itself, are gone.
- llm reads reply fields with `Predicate.isObject` (and
  `Predicate.isObjectOrArray` where an array body is read on purpose),
  not its own `isFields`.
- A `Duration.millis(n)` passed where a `Duration.Input` is taken is the
  number itself.
- The CLI joins its approval answers and the `--approval-policy` help with
  `formatWordList`, so a two-answer prompt no longer reads `a, or b`.

## Open

1. **llm's `sortedJson`** (`packages/llm/src/api/continuation.ts`, read by
   `continuation.ts` and `failureReply.ts`) is a hand-written stable
   stringify. `safe-stable-stringify`, which the harness already depends
   on, gives the same text for every JSON value (it sorts keys by code
   unit, as `Order.String` does), and differs only where the current code
   throws: a bigint or a cycle. The swap needs `safe-stable-stringify` added
   to `@texra-ai/llm`'s published dependencies, which is the owner's call;
   stored continuation anchors hash this text, so it must stay byte-identical.

2. **The OAuth requests** (`packages/llm/src/oauth/oauthRequest.ts`,
   `packages/llm/src/oauth/loopbackLogin.ts`) build their form body and
   `Accept` header by hand and wrap their timeouts in `Duration.millis`;
   `HttpClientRequest.bodyUrlParams`, `acceptJson` and duration strings do
   the same. They are sign-in code, so the change is its own pull request,
   left for the owner.

## Checked and left

- **The WebSocket frame buffer**
  (`packages/llm/src/api/openaiResponsesWebSocket.ts`): a
  `Stream.fromIterableEffectRepeat` would hide the buffer, and the turn's end
  reads it to reject data buffered past the terminal event.
- **`refuseAmbientHeaders` through `Config`**
  (`packages/llm/src/api/transport.ts`): the provider SDKs read
  `*_CUSTOM_HEADERS` from the live `process.env`, while the default
  `ConfigProvider` copies the environment once and a host's provider copies
  it when its layer is built. A `Config` read would miss a variable set
  after that copy, which the SDK still sends, and refuse a project `.env`
  value the SDK never sees.
- **`Record.filter`** in `packages/llm/src/api/anthropicMessages.ts` and
  `packages/llm/src/errors.ts`: Effect's `Record.filter` does not take a
  type with optional keys without a cast.
- **`Record.map` in `packages/harness/src/logger/redaction.ts`**: it copies
  own symbol-keyed properties (`{ ...self }`), which `Object.fromEntries`
  drops, so redacted Effect errors would log differently.
- **`Record.mapKeys` in `packages/harness/src/controllers/session/rowCodec.ts`**:
  exact, but longer than the loop it replaces.
- **`path.posix.normalize(normalizeFilePath(x))`**
  (`packages/harness/src/common/storage/storageLayout.ts`,
  `packages/harness/src/common/storage/fileLocation.ts`): pathe's `normalize`
  also uppercases a drive letter, so it is not exact.
- **The chat export's local date**
  (`packages/texra/src/controllers/export/chatExport/filenames.ts`):
  `Intl.DateTimeFormat('en-CA')` gives `YYYY-MM-DD` only by the ICU data's
  current choice for that locale.
- **`existsSync(bundle)`** in `packages/texra/src/controllers/server/client.ts`
  and the synchronous reads in `packages/harness/src/platform/defaults/jsonStore.ts`:
  a plain `get` follows the file synchronously by design, and the bundle
  check runs before any `FileSystem` is in reach.
