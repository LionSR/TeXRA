# Hand-written code a package covers: open items

Date: 2026-11-23
Status: proposed

Origin: the scheduled audit for brute-force or ad-hoc code that a
well-maintained npm package (first of all one already installed), a Node
built-in or Effect would replace. It read the tree nineteen times between
2026-11-23 and 2026-12-17 and appended each run to this note; from the
sixth run on no package swap above ten lines turned up, and the runs fixed
faults in hand-written code instead. This note keeps what is still open and
what was checked and left; the run-by-run record is in git history. Checked
against the tree on 2026-12-17.

## Open

### Needs a run this audit cannot make

1. **Job-control suspend re-implements Ink's `suspendTerminal`**
   (`packages/cli/src/tui/terminalCleanup.ts`: the `suspend` and `resume`
   pair with `KITTY_PUSH_DISAMBIGUATE` and `REARM_INPUT_MODES`, about 30
   lines, and the kitty flags `packages/cli/src/chat/tui/runChatTui.tsx`
   passes to keep them in step). Ink 8, already the CLI's renderer, pops
   and re-pushes the kitty flags it was given, turns raw mode and bracketed
   paste off and on, and redraws; a callback that stops the process and
   resolves on `SIGCONT` would put Ctrl-Z on it. `release` stays: the
   `exit` hook must be synchronous. Ink also erases its frame on suspend,
   which the hand-written path does not, so this needs Ctrl-Z and `fg`
   tried in a real terminal, in more than one emulator.
2. **zsh completes nothing for a command after a global flag**
   (`packages/cli/src/commands/completion/completionZsh.ts`): the command
   scan stops at the first word that is not a command name, so
   `texra --cwd /x models show <TAB>` falls to the root's arguments. bash
   skips flags and their values in the same scan. The repeatable flags
   (`--source`, `--input`, `--context`) also carry no `*`, so zsh offers
   each once. No zsh ran in these sessions, and the last zsh change was
   read and not run either, so this wants a run before more is written.
3. **The Codex limits read writes its own JSON-RPC lines** (`codexRequests`
   and the `id: 2` its answer is matched on, in
   `packages/harness/src/agent/runtime/modelAccess/planQuotas.ts`, about 40
   lines), while `connectJsonRpcProcess`
   (`packages/harness/src/tools/jsonRpc.ts`) with line framing serves the
   Antigravity tool. Moving the read onto the connection deletes the
   request text and the line filter, and gives a signed-out Codex's error a
   message. It sends `"jsonrpc": "2.0"`, which Codex's app server leaves
   out of its own lines; whether it accepts the field needs a run against a
   Codex CLI.
4. **The SDK's Responses WebSocket client for
   `packages/llm/src/api/openaiResponsesWebSocket.ts`.** `openai` ships
   `ResponsesWS` over the same `ws` package. Ours is about 370 lines on
   Effect's `Socket`: one connection per binding replaced after 55 minutes,
   a semaphore for one turn at a time, typed `ModelError`s, and a retry
   with a refreshed ChatGPT session token. `ResponsesWS` is an event
   emitter with its own reconnect and send queue, built from an `OpenAI`
   client and its API key. Taking it means turning its reconnect off (the
   harness retries over rows), passing the session token through its socket
   hook, and wrapping its async iterator in a scoped stream, so the
   deletion is smaller than the file. It needs a run against OpenAI with a
   key and with a ChatGPT session, and the transport is experimental and
   off by default.
5. **Three faults that need a Mac or the desktop editor to confirm.**
   Cmd+Option+E may report `Dead` (a dead key on the US layout), which
   `latinKey` (`packages/texra/src/ui/wa/keyActivation.ts`) passes through
   and the desktop shortcut registry drops. The Monaco BibTeX and LaTeX
   grammars (`packages/texra/src/ui/monaco/monacoLoader.ts`) read `%`
   inside a URL as a comment. A `\criticize` call spanning lines is
   underlined on its first line only
   (`packages/extension/src/frontend/latex/inlineCriticism.ts`).

6. **Found projects are keyed by the folder's spelling, open ones by its
   canonical path** (`packages/texra/src/controllers/onboarding/agentHistoryProjects.ts`:
   `path.resolve(use.folder)` against folders from
   `canonicalizeWorkspaceRoot`). On Windows a history that records
   `c:\Users\me\paper` (the spelling of a `file:///c%3A/…` URI) would list
   the folder beside `C:\Users\me\paper` and offer an open project again.
   Whether any agent's history writes a lowercase drive needs a Windows
   history to read.

### Needs a decision

7. **The caret of a scrolled one-row prompt sits one character late**
   (`textInputDisplayWindow`, `packages/cli/src/chat/tui/input/textInputDisplay.ts`).
   With the cursor on the first character of the visible row, the leading
   ellipsis takes that character's place and the caret is drawn on the
   next one, so two cursor positions look the same. Wrapping rows after
   the first one column narrower would keep the ellipsis off the text; it
   changes where every long prompt wraps, so it is the owner's choice.

8. **A JavaScript lexer reads a program file's header** (`readDeclarations`
   in `packages/harness/src/common/plugins/pluginPrograms.ts`, about 135
   lines). A cursor walks whitespace, comments, quoted literals with
   escapes and `[...]` lists to read `export const description` and
   `export const uses` without running third-party code. `acorn` (no
   dependencies, already in the lockfile as a transitive dependency) would
   parse the module, and checking that the first two statements are
   `export const` of a string literal and an array of them is about twenty
   lines. Against it: a parser reads the whole file, so a syntax error
   anywhere rejects a program whose header is fine; it is a new dependency
   of the published SDK; and the header reader accepts strictly less than
   any engine, where a parser would accept or reject by acorn's grammar
   while the script sandbox runs QuickJS's. The owner's call.
9. **Ctrl+Alt shortcuts do not answer under AltGr.** On a Windows layout
   where Ctrl+Alt is AltGr (German, Polish), `ctrl+alt+e` reports `€` and
   `ctrl+alt+m` reports `µ`, so Run Task and New Task
   (`packages/texra/src/shared/commands/catalog.ts`) do not answer. Matching
   those by physical key would take the characters away from someone typing
   them; other chords for the two commands is the owner's choice.
10. **A self-hosted Overleaf URL on `http:` is cloned over `https:`.**
    `parseLatexGitUrl` accepts both protocols; `overleafGitClone`
    (`packages/texra/src/latex/overleafProject.ts`) writes `https://` and
    `protocol=https`. Either the remote carries its protocol, which sends
    the token in the clear to anything but localhost, or `http:` is rejected
    with a message.
11. **A stable release cut from `release/0.40` would open a PR that sets
    `main` to that version** (`.github/workflows/version-bump.yml` checks
    out and targets `main` for any tag without a `-`). Run with
    `--from v0.40.3 --check`, `scripts/bump-workspace-version.mjs` reports
    that it expected 0.40.4 and found the preview version. A person merges
    the PR, so the harm is a wrong PR; the target branch is the owner's
    call.
12. **The Codex limits read finds no npm-installed Codex on Windows.** The
    app's `codex` tool finds the native binary inside a global
    `@openai/codex` install (`findCliBinary`,
    `packages/texra/src/tools/agentCli/vendorPackages.ts`); the limits read
    in the harness (`askCodex`, through `whichOnExtendedPath`) finds only an
    executable on the search path, so such an install shows no limits
    before the first reply. The lookup is the app's and the read the
    harness's; a port for one binary is more than the read is worth unless
    a second harness caller appears.
13. **MiniMax and Meta declare the `sk-` key shape for redaction**
    (`SK_KEYS`, `packages/llm/src/providers/providerPlugins.ts`). Whether
    either issues a key of another shape was not established; the GLM
    provider did, and its key went unredacted until its shape was added.
14. **markdown-it-texmath inserts KaTeX's output as a replacement pattern**
    (`rule.tmpl.replace(/\$1/, …)` in version 1.0.0): a `$&` or `$1` in the
    rendered HTML is read as one. KaTeX's output for `\$\&` holds no such
    pair today. It is the package's own line; report it upstream if a case
    turns up.

## Checked and left

### Packages declined

- **`Jwt.decodeUnverified` (`effect/jose`) for `decodeJwtClaimsWithSchema`**
  (`packages/llm/src/oauth/jwtDecode.ts`): it returns an Effect, and the
  callers build a session synchronously; making that effectful to save a
  `split('.')` is the larger change.
- **`semver` for `scripts/release-version.mjs`**: the release jobs run the
  script before the workspace is installed, and it accepts only `X.Y.Z`
  and `X.Y.Z-preview.N`, which a general parser would widen.
- **`OFFICE_MIME_TYPES` derived through `mime-types`**
  (`packages/harness/src/utils/files/mimeUtils.ts`): the MIME set is not a
  second spelling of the extension list; `mime-types` maps `.dot`, `.xlt`,
  `.pps` and others to the same types, and the read tool accepts those
  through the MIME set.
- **`slice-ansi` for `splitRawAtVisiblePrefix`**
  (`packages/cli/src/tui/ansiWrap.ts`): it needs the raw bytes of the
  prefix, where `slice-ansi` re-emits the open styles on each side. The
  tokenizer under it also serves the streaming no-color stripper, which
  must hold a sequence split across two writes.
- **`mime-types` for the pasted-image table**
  (`packages/texra/src/ui/progress/clipboardImages.ts`): webview code;
  `mime-types` requires `node:path` and all of `mime-db`.
- **`cross-spawn` for `escapeCmdArgument`**
  (`packages/harness/src/utils/system/windowsCommandLine.ts`), and the
  **`open` package for `packages/cli/src/runtime/models/browser.ts`**: both
  spawn outside Effect's `ChildProcess`, and `cross-spawn` 7.0.6 carries
  the backslash fault this code fixed.
- **`lru-cache` for `digestMemo` and the Anthropic thread map**
  (`packages/llm/src/api/`): llm does not depend on it, and the thread map
  looks up by prefix and removes on read.
- **`vscode-jsonrpc` for the `Content-Length` framing**
  (`packages/harness/src/tools/jsonRpc.ts`): a new dependency for 45 lines.
- **`minisearch` for the BM25 ranker in `searchTools`**
  (`packages/harness/src/tools/codemode/discovery.ts`): a new dependency of
  the published SDK for 65 lines with no fault; it scores under other
  constants, so rankings would change.
- **An image package for `gifFrameCount`** (`packages/llm/src/protocol.ts`):
  llm has none, and `image-size` in the harness reports dimensions only.
- **`diff` or `node-diff3` for `mergeEditOnto`**
  (`packages/harness/src/tools/unifiedDiff.ts`): jsdiff has no `merge`, and
  neither applies the rule that touching edits conflict.
- **`cli-truncate` with `position: 'start'` for `leadingEllipsisDisplay`**
  (`packages/cli/src/chat/tui/input/textInputDisplay.ts`): the marker is
  shown even when the text fits, and the caller needs the count of code
  units removed.
- **highlight.js's `diff` grammar for `getDiffLineClass`**
  (`packages/texra/src/ui/progress/formatters/htmlBuilders.ts`): about 25
  lines against a new grammar in the webview bundle and restyled classes.
- **`file-type` for the arXiv sniff and the office-container check**
  (`packages/texra/src/latex/arxivProcessor.ts`,
  `packages/harness/src/tools/ReadTool.ts`): a new dependency for three
  magic numbers each, and it cannot tell a gzipped tar from a gzipped file
  without the same decompress-and-look.
- **`markdown-it` for the link and heading reader in
  `scripts/check-guidance-refs.mjs` and the fence tracking in
  `scripts/check-proposal-status.mjs`**, with `minimatch.braceExpand` and
  `pretty-bytes` for two script helpers: the scripts run on bare Node
  before anything is installed, and none of the packages is a root
  dependency.
- **`update-notifier`, `clipboardy`, `electron-log`**: each spawns or
  stores outside Effect or lacks the case the code handles (Homebrew,
  OSC 52, images).
- **`ansi-escapes` for the clear-screen constants in
  `packages/cli/src/tui/terminalCleanup.ts`**: six constants against a
  dependency the CLI does not declare.
- **A zip library for the `unzip` spawn in
  `scripts/verify-vsix-contents.mjs`, and an edit-distance package for the
  CLI's `editDistance`**: neither is a dependency, and each replaces under
  fifteen lines.
- **`@agentclientprotocol/sdk` for
  `packages/texra/src/tools/agentCli/antigravity.ts`**: it would replace
  the five wire schemas (about 85 lines), but it has Zod as a peer
  dependency, which this tree removed, and a Promise-based connection whose
  handlers would each need a runtime. The tool also uses two methods that
  are the CLI's own, which the package's types do not name.
- **An icon package for `MAKER_MARKS`**
  (`packages/texra/src/ui/wa/makerMarks.ts`): twelve path strings are in
  the bundle under the source's licence; a package would add a dependency
  to the UI kit to read the same twelve.
- **`disposable-email-domains-js` for the sign-up blocklist**
  (`supabase/functions/before-user-created/emailPolicy.ts`): the list is
  the domains seen farming accounts; the package's tens of thousands would
  change who can sign up, which is a policy decision.
- **`hono/cors` for `supabase/functions/_shared/cors.ts`**: only
  `auth-device` is a Hono app, and the shared handler answers a disallowed
  origin with 403 and a request without an `Origin` with `*`, neither of
  which the middleware does.
- **`jsr:@std/html` for `escapeHtml` in `supabase/functions/auth-bridge/`
  and Effect `Schema` for the request bodies of `auth-device`**: the first
  function has no import map and the helper is five replacements; the
  second does not load Effect, and each read is one line.

### Effect and built-ins declined

- **`JsonPointer.parseUriFragment` for the `$ref` walk in `typeOf`**
  (`packages/harness/src/tools/codemode/declarations.ts`): it returns
  `undefined` for a fragment holding a character that should have been
  percent-encoded, and a third-party tool's `#/$defs/Some Name` resolves
  today. `Codegen.propertyKey` and `Codegen.docComment` for the same file
  are marked experimental and replace about fifteen lines.
- **`Intl.NumberFormat` for `formatCompactTokenCount` and `formatCostUsd`**:
  compact notation prints `12K` where the code prints `12k` and `4.1K` for
  4097 where it prints `4k`, and the currency style adds group separators
  and moves the minus sign.
- **`RcMap` for `withPerKeyLane`**
  (`packages/harness/src/utils/core/perKeyQueue.ts`): the callers pass
  their own `Map` or `WeakMap` and rely on the key's lifetime; `RcMap`
  would make each call scoped.
- **`URLPattern` for the `executions` path table**
  (`packages/harness/src/tools/ExecutionsTool.ts`): not a Node 22 global.
- **`readDirectory({ recursive: true })` and `fs.cp` for the plugin digest
  walk and `copyPlugin`**
  (`packages/harness/src/common/plugins/pluginDigest.ts`): the walk skips
  `.git`, and the copy re-points a link inside the plugin, which `fs.cp`
  does not.
- **`pathToFileURL` for the SQLite URI filename**
  (`packages/harness/src/controllers/session/databaseLayer.ts`): it writes
  `file:///C:/…` and encodes more than the three characters SQLite reads.
- **`Stream.fromReadableStream` for `pullStream`**
  (`packages/llm/src/api/transport.ts`): the abort-before-cancel order is
  the point.
- **`fileURLToPath` for `filePathOfFileUrl`**
  (`packages/harness/src/utils/core/pathBasics.ts`): the module is in the
  browser closure.
- **`readline.clearLine` for `CLEAR_LINE`**
  (`packages/cli/src/runtime/headless/runProgressRenderer.ts`): it writes
  to the stream itself; the constant is joined into one write.
- **`HttpClient.retryAfterAtMost` for llm's `retryAfterMsOf`**
  (`packages/llm/src/errors.ts`): it reads an SDK's `Headers`, not an
  `HttpClient` response.
- **`String.hasNonWhitespace` for the `.trim() !== ''` tests**: no shorter
  at any site.
- **`Completions.generate`, `TerminalCapabilities` and `Prompt.Confirm`
  (`effect/cli`)**: static completion scripts only; one colour verdict
  where the CLI decides per stream, read before any runtime exists; a
  prompt that draws its own interface.
- **Ink 8's `useAnimation` for `useLiveNowMs`**
  (`packages/cli/src/tui/useLiveNowMs.ts`): its frames count from each
  subscriber's start, and the status bar, the confirm card and the subagent
  list share one clock in phase.
- **`FileSystem.glob` for the app's two uses of `glob`**
  (`packages/texra/src/controllers/session/taskFiles.ts`,
  `packages/texra/src/platform/defaults/commandDirs.ts`): the first needs
  `hasMagic` and `windowsPathsNoEscape`; the second runs synchronously
  while the process layer is built.
- **`util.parseArgs` for `/login`'s two flags**: fifteen lines, no fault.
- **The provider SDKs' own retries**: every adapter sets `maxRetries: 0`,
  since a turn retries in `ModelInvoker.invoke` over its rows.

### Behavior left as it is

- **A comment-aware `findBraceBalancedMacroCalls`**
  (`packages/texra/src/latex/braceBalancedMacro.ts`): a parser spike found
  three real differences (a commented-out call, a call inside `\verb`, a
  brace inside a comment), but the `annotate` program writes each
  annotation into compiled text, and a commented-out one is decorated, not
  acted on. The parser itself is recorded as `LATEX-unified-latex-parser`
  in `.agents/docs/refuted-candidates.json`.
- **The string case of `toUint8Array`**
  (`packages/harness/src/tools/emlParser.ts`): the parser's default returns
  an `ArrayBuffer`, so the base64 line never runs, but its type is still
  the three-way union and the narrowing would stay.
- **`validateWorkflowIdentity` rejects a branch name holding `@`**
  (`supabase/functions/github-app-token-exchange/auth.ts`): splitting at
  the first `@` would read the workflow file `texra.yml@x.yml` as
  `texra.yml`; the check rejects what it cannot tell apart, on purpose.
- **A media-type table for `web_fetch`**: an allow-list of text types
  misses the next one; the body's own NUL characters decide.
- **`--no-<name>` offered for every switch in completion**: the parser
  takes it only where the descriptor leaves the negation open.
- **Names the file list hid by accident of spelling stay shown**
  (`passesFileFilters`): `drawings`, `conversions` and `mytemplate` were
  hidden by a substring match, and nothing says they should be.
- **An empty `NO_COLOR=` turns colour off** (`resolveStreamColor`): the
  comment says any value, on purpose.
- **Small cases with no known input**: a function replacement for the
  restored `\bibliography` in `packages/texra/src/latex/latexdiff.ts`
  (names hold no `$` in practice); the TikZ picture suffix past the 26th
  picture of one figure (`packages/texra/src/latex/tikzPictures.ts`); a
  JSON error reply whose content type is not lowercase
  (`packages/llm/src/api/openaiResponses.ts`); a quote in the path of
  `VACUUM INTO` in test support; a lone carriage return as a line break in
  a command's delivery (`packages/harness/src/tools/bashDelivery.ts`); the
  number field's float step (`packages/texra/src/ui/wa/settingsSection.ts`),
  whose steps in use are exact; `formatRelativeTime` at a quarter or year
  boundary; a trailing dot in a blocked sign-up domain; `bearerToken`
  matching `Bearer ` by case in `supabase/functions/`.
