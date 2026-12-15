# Hand-written code a package covers: what the 2026-11-23 audit left open

Date: 2026-11-23
Status: proposed

Origin: the scheduled audit for brute-force or ad-hoc code that a
well-maintained npm package (first of all one already installed), a Node
builtin or Effect would replace. One read-only sweep covered every
package's `src`, `scripts/` and `supabase/functions/` for twelve families
(byte, duration and relative-time formatting; ANSI and terminal width;
semver; MIME and HTTP status tables; caches; globs, ignore files and paths;
argument and shell parsing; HTML and URL escaping; JSON and cloning; retry,
SSE and encoding helpers; BibTeX and identifiers; frontmatter, wrapping,
archives). Each candidate was then read against the code,
`.agents/docs/refuted-candidates.json`, the open PR (#15196) and the
earlier notes in this directory.

Most families are already on a package or a builtin: `pretty-bytes`,
`Duration.format`, `Intl.RelativeTimeFormat`, `stripVTControlCharacters`,
`string-width` / `wrap-ansi` / `slice-ansi` / `cli-truncate`, Effect
`SemVer`, `http-status-codes`, `lru-cache`, `pathe`, `ignore`,
`node:util` `parseArgs`, `yaml`, Effect `Tar`, `safe-stable-stringify`,
`diff-match-patch`, `Schedule`. No hand-written SSE parser, JSONC stripper,
deep-equal, deep-clone, debounce, CSV reader, port finder or lock file
exists.

The PR that adds this note lands one finding:

- **GitHub query strings.** Every GitHub GET concatenated its own
  `?per_page=…&since=…`; `withSince` picked `?` or `&`, the repository
  poller wrote `&since=` itself, and the current-branch lookup left the
  owner in `head=` unencoded. `ghGet` and `pollGet` take `params` and
  Effect's `HttpClient` encodes them (`urlParams`); `githubPaths.ts` is
  deleted. The requests on the wire are the same, parameter for parameter.

## Open

Ranked by the code each would replace. npm's download counts could not be
read from this run (`api.npmjs.org` is outside the session's network
policy); release dates are from `registry.npmjs.org`.

1. **HTML in a model's markdown, rewritten by regular expressions in the
   terminal client** (`packages/cli/src/chat/tui/render/htmlMarkdownNormalize.ts`,
   463 lines, one caller in `transcriptEntries.ts`). About thirty patterns
   (an HTML attribute grammar among them) turn `<strong>`, `<em>`, `<code>`,
   `<p>`, `<div>`, `<br>`, `<h1>`–`<h6>` and `<blockquote>` into markdown
   before markdown-it parses the text, and two thirds of the file shields
   math, currency and shell `$` from those patterns.
   - Candidate: **markdown-it** itself
     ([npm](https://www.npmjs.com/package/markdown-it), 15.0.3, published
     2026-10-16, already a dependency of the CLI and the app). With
     `html: true` it tokenizes these tags as `html_inline` / `html_block`,
     and `ansiMarkdown.ts` would map the known tags to the styles it
     already emits. The tokenizer knows where code spans and math end, so
     the shielding has nothing left to protect.
   - Not **turndown**
     ([npm](https://www.npmjs.com/package/turndown), 7.2.5, published
     2026-11-04, already a harness dependency): it takes a whole HTML
     document, would escape the markdown around the tags, and brings a DOM
     into the CLI bundle.
   - Needs a decision: the shared renderer sets `html: false`
     (`packages/texra/src/ui/markdown/createMarkdownRenderer.ts`) so a
     webview never renders a model's HTML. The terminal would need its own
     instance or a rule over the tokens, and the golden TUI frames checked
     for every tag.
   - Taken on 2026-11-24: the normalizer is deleted. The terminal's own
     markdown-it instance sets `html: true` with `html_block` off, and a
     core rule in `ansiMarkdown.ts` (`applyHtmlTags`) turns each known tag
     into the token its markdown equivalent produces: paired `<strong>` /
     `<b>` / `<em>` / `<i>` into emphasis, `<br>` into a hard break, and
     `<p>`, `<div>` and paired `<h1>`–`<h6>` / `<blockquote>` into the
     paragraph, heading and blockquote blocks the paragraph is split into
     (`<blockquote>` and `<h1>`–`<h6>` pair across paragraphs, so a quote or
     heading with blank lines in it covers each one). A `<code>` element becomes a backtick code span
     in the inline source before inline parsing (`codeElementsToSpans`), so
     its body prints as written. Any other tag, and an
     unpaired one, prints as its text. Math needs no second shield: the
     render shield already sets math aside before markdown-it parses; it
     now ends a `$…$` candidate at a `<code>` element or a closing tag the
     terminal styles, so `<code>$HOME</code> or <code>$PATH</code>` stays
     two shell variables. The shared web renderer keeps `html: false`.

2. **A JavaScript lexer for a program file's header**
   (`readDeclarations` in
   `packages/harness/src/common/plugins/pluginPrograms.ts`, about 135
   lines). A cursor walks whitespace, comments, quoted literals with
   escapes and `[...]` lists to read `export const description` and
   `export const uses` without running third-party code.
   - Candidate: **acorn**
     ([npm](https://www.npmjs.com/package/acorn), 8.19.0, published
     2026-10-05, no dependencies; 8.18.0 is already in the lockfile as a
     transitive dependency). Parsing the module and checking that the first
     two statements are `export const` of a string `Literal` and an
     `ArrayExpression` of them is about twenty lines.
   - What it changes: a parser reads the whole file, so a syntax error
     anywhere refuses a program whose header is fine, where the cursor
     stops after two statements. It is also a new dependency of the
     published SDK. Both are the owner's call.

3. **base64url and hex written by hand in the device-flow function**
   (`supabase/functions/auth-device/crypto.ts`). `randomBase64Url` builds a
   binary string for `btoa` and rewrites three characters; `sha256Hex` pads
   each byte.
   - Candidate: `jsr:@std/encoding` (`encodeBase64Url`, `encodeHex`), or
     `Uint8Array.prototype.toBase64({ alphabet: 'base64url', omitPadding:
     true })` and `toHex()` once the Edge runtime's Deno has them.
   - Not done here: no Deno runs in this session, so neither the import
     map change nor the runtime's support could be checked.

4. **CORS headers written by hand** (`supabase/functions/_shared/cors.ts`,
   73 lines). `auth-device` already serves through `@hono/hono`, whose
   `hono/cors` covers it; the other functions are not Hono apps, so this
   follows moving them, not the other way round.

## Checked and declined

- **`Jwt.decodeUnverified` (`effect/jose`) for
  `decodeJwtClaimsWithSchema`** (`packages/llm/src/oauth/jwtDecode.ts`,
  six lines of body). It returns an Effect, and both callers are the
  synchronous `buildSession` of the subscription coordinator; making that
  effectful to save a `split('.')` is the larger change.
- **`semver` for `scripts/release-version.mjs`.** The script states that
  it needs only Node because the release jobs run it before the workspace
  is installed, and it accepts only `X.Y.Z` and `X.Y.Z-preview.N`, which a
  general semver parser would widen.
- **`OFFICE_MIME_TYPES` derived from `OFFICE_EXTENSIONS` through
  `mime-types`** (`packages/harness/src/utils/files/mimeUtils.ts`). The
  MIME set is not a second spelling of the extension list: `mime-types`
  maps `.dot`, `.xlt`, `.pps` and others to the same types, and the read
  tool accepts those through the MIME set.
- **`slice-ansi` for `splitRawAtVisiblePrefix`**
  (`packages/cli/src/tui/ansiWrap.ts`). It needs the raw bytes of the
  prefix; `slice-ansi` re-emits the open styles on each side. The tokenizer
  under it (`ansiEscapes.ts`) also serves the streaming no-color stripper,
  which must hold a sequence split across two writes and so cannot use
  `stripVTControlCharacters`.
- **`cli-truncate` for `truncateLineToWidth`**
  (`packages/cli/src/runtime/approval/approvalSummaries.ts`). The limit
  there is a character budget on what an approval prompt holds
  (`boundedLines` counts `length`), not a column fit.
- **`mime-types` for the pasted-image table**
  (`packages/texra/src/ui/progress/clipboardImages.ts`). Webview code;
  `mime-types` requires `node:path` and all of `mime-db`.
- **`cross-spawn` for `escapeCmdArgument`**
  (`packages/harness/src/utils/system/windowsCommandLine.ts`). Ten lines
  kept so every spawn stays on Effect's `ChildProcess`.
- **`lru-cache` for `digestMemo` and the Anthropic thread map**
  (`packages/llm/src/api/`). llm does not depend on `lru-cache`, and the
  thread map looks up by prefix and removes on read (declined for Effect
  `Cache` on 2026-11-20 for the same reason).
- **`vscode-jsonrpc` for the `Content-Length` framing**
  (`packages/harness/src/tools/jsonRpc.ts`). A new dependency for 45
  lines; the quadratic copy in `takeFrames` is item 3 of the 2026-11-22
  consolidation note.
- **`StatusCodes.OK` for the `200` / `304` the pollers compare.** Those
  are the discriminant of `ConditionalResponse`, a union this code
  defines, not a status read off a response.
- **`minimatch.braceExpand` in `scripts/check-guidance-refs.mjs`** and
  **`pretty-bytes` in `scripts/verify-desktop.mjs`**: neither package is a
  root dependency, and each helper is under fifteen lines.

## The 2026-11-25 run

Two read-only sweeps (the harness and llm; the app, the hosts, `scripts/`
and `supabase/functions/`) over the families the first run did not name:
fuzzy matching and edit distance, natural sort, plural and list wording,
number, percent and date formatting, grapheme segmentation, regex escaping,
stream collection, ids and hashes, deep merge and clone, `.env` and XML
parsing, git output, process trees, executable lookup, file watching,
debounce and polling, line diffs, templates, URL and header parsing, array
grouping and chunking, caches, key parsing, colour maths, DOM helpers,
syntax highlighting, shell completion, opening URLs and temp directories.
Each is on a builtin, `Intl`, Effect or an installed package already. The
paths #15229 and #15230 delete were left out.

Landed, all small:

- **One natural-sort collator for the file tree.** The main process sorted
  each directory listing with `localeCompare(…, { numeric, sensitivity })`
  and the renderer sorted it again by the same rule, directories first.
  The listing now comes as the file system returns it and `editorTree.ts`, the one
  place that shows it, compares through one `Intl.Collator` instead of
  building a collator on every comparison.
- **`collapseWhitespace` for four inline copies** of
  `replaceAll(/\s+/g, ' ').trim()` in the harness.
- **The run listing sorts on `launchedAt`** before it reads each run,
  instead of parsing the ISO text it had just written, twice per
  comparison.
- **The quota percentage is the rounded number.** A value rounded to one
  decimal already prints as `toFixed(1)` would, so the integer check and
  its two branches were one template.

### Checked and declined on 2026-11-25

- **`JsonPointer.parseUriFragment` (Effect) for the `$ref` walk in
  `typeOf`** (`packages/harness/src/tools/codemode/declarations.ts`). It
  decodes `~1` and `%XX`, which the `split('/')` does not, but it returns
  `undefined` for a fragment holding a character that should have been
  percent-encoded, and a third-party tool's `#/$defs/Some Name` resolves
  today.
- **minisearch for the BM25 ranker in `searchTools`**
  (`packages/harness/src/tools/codemode/discovery.ts`, about 49 lines).
  It scores with BM25+ under other constants, so rankings change; the
  tokenizer, stop words and plural rule would stay; and it is a new
  dependency of the published SDK.
- **`Intl.NumberFormat` for `formatCompactTokenCount` and
  `formatCostUsd`.** Compact notation prints `12K` where the code prints `12k`, and
  `4.1K` for 4097 where it prints `4k`; the
  raw-until-4096 rule stays; the currency style adds group separators and
  moves the minus sign.
- **An image package for `gifFrameCount`**
  (`packages/llm/src/api/openaiResponsesCodec.ts`). llm has none, and
  `image-size` in the harness reports dimensions only.
- **`diff` or `node-diff3` for `mergeEditOnto`**
  (`packages/harness/src/tools/unifiedDiff.ts`). jsdiff 9 has no `merge`,
  and neither applies the rule that touching edits conflict.
- **The string case of `toUint8Array`**
  (`packages/harness/src/tools/emlParser.ts`). postal-mime's default
  returns an `ArrayBuffer`, so the base64 line never runs, but its type is
  still the three-way union and the narrowing would stay.
- **`cli-truncate` with `position: 'start'` for `leadingEllipsisDisplay`**
  (`packages/cli/src/chat/tui/input/textInputDisplay.ts`). The marker is
  shown even when the text fits, and the caller needs the count of code
  units removed, so both ends stay hand-written.
- **highlight.js's `diff` grammar for `getDiffLineClass`**
  (`packages/texra/src/ui/progress/formatters/htmlBuilders.ts`). About 25
  lines against a new grammar in the webview bundle and restyled classes.
- **The `open` package for `packages/cli/src/runtime/models/browser.ts`.**
  It spawns outside Effect's `ChildProcess`, the reason `cross-spawn` was
  declined.
- **`disposable-email-domains-js` for the sign-up blocklist**
  (`supabase/functions/before-user-created/emailPolicy.ts`). The list is
  the 32 domains seen farming accounts; the package's tens of thousands
  would change who can sign up, which is a policy decision.
- **`nanoid`'s `customAlphabet` for `randomUserCode` and `jsr:@std/html`
  for `escapeHtml`** (`supabase/functions/auth-device/`,
  `supabase/functions/auth-bridge/`). They join open item 3: no Deno runs
  in these sessions to check an import map change.

This theme has now been read three days running and the last two runs
found under a hundred lines between them. What is left is items 2 to 4
above, each waiting on a decision or a Deno runtime.

## The 2026-11-26 run

Two read-only sweeps (the hosts and scripts; the harness, llm, the app and
`supabase/functions/`) over families no earlier run named: terminal control
sequences, capability and CI detection, the clipboard, spinners and
symbols, key parsing, update checks, config directories, TOML and INI,
tables, colour maths, Electron window state and settings, archives and
downloads; partial JSON, response headers, file-type and charset sniffing,
HTML entities, indentation, patch parsing, OAuth, proxies, address checks,
token estimates, JSON Schema walking, Office and PDF reading, markdown by
regex, cron and durations, queues and graphs, locks and timeouts. Each is
on a builtin, Effect or an installed package already, except the items
below.

Landed:

- **The desktop dev launcher starts Vite through its API.**
  `packages/desktop/scripts/dev.mjs` found a free port by opening and
  closing a socket, spawned the Vite CLI on it through the package manager
  and fetched the URL up to a hundred times until it answered. It calls
  `createServer` and `listen` from **vite**
  ([npm](https://www.npmjs.com/package/vite), 8.3.8, already a desktop
  dependency), as `packages/desktop/tests/e2e/devStartup.spec.ts` does:
  Vite binds port 0 and `listen` resolves when it serves. The main-process watcher is started
  as its own Node process, so the stop signal reaches it; started through
  `pnpm run`, it outlived the launcher. The `watch:main` script, whose one
  caller was the launcher, is gone.

### Open after 2026-11-26

5. **Job-control suspend re-implements Ink's `suspendTerminal`**
   (`packages/cli/src/tui/terminalCleanup.ts`, the `suspend` / `resume`
   pair and `KITTY_PUSH_DISAMBIGUATE` / `REARM_INPUT_MODES`, about 30
   lines, with the kitty flags `runChatTui.tsx` passes to keep them in
   step). **ink** 8 ([npm](https://www.npmjs.com/package/ink), already the
   CLI's renderer) pops and re-pushes the kitty flags it was given, turns
   raw mode and bracketed paste off and on, and redraws; a callback that
   stops the process and resolves on `SIGCONT` would put Ctrl-Z on it.
   `release` stays: the `exit` hook must be synchronous. Ink also erases
   its frame on suspend, which the hand-written path does not, so this
   needs Ctrl-Z and `fg` tried in a real terminal, more than one emulator.
6. **An arXiv source's extension is read from the content type by
   substring** (`getExtensionFromContentType` in
   `packages/texra/src/latex/arxivProcessor.ts`): `includes('tex')` is true
   of `text/html`, so an HTML page answered with 200 and no
   `Content-Disposition` would be saved as `.tex`. Compare the media type
   (the text before `;`) instead. Both open PRs edit the file; take it
   after them.
   - Taken on 2026-11-27, by removing the question: see that run below.

### Checked and declined on 2026-11-26

- **markdown-it for the link and heading reader in
  `scripts/check-guidance-refs.mjs`** (about 137 lines) and the fence
  tracking in `scripts/check-proposal-status.mjs`. Both scripts state that
  they run on bare Node before anything is installed, and markdown-it is
  not a root dependency.
- **`Codegen.propertyKey` and `Codegen.docComment` (Effect) for the key
  quoting and doc comments in
  `packages/harness/src/tools/codemode/declarations.ts`.** Both are marked
  experimental, `docComment` takes no indent, and together they replace
  about fifteen lines.
- **`RcMap` (Effect) for `withPerKeyLane`**
  (`packages/harness/src/utils/core/perKeyQueue.ts`). The callers pass
  their own `Map` or `WeakMap` and rely on the key's lifetime; `RcMap`
  would make each call scoped.
- **markdown-it for `collectLatexFencedBlocks`**
  (`packages/texra/src/agent/output/extraction/contentSimilarity.ts`). It
  departs from CommonMark on purpose: fences at any indentation, an
  unclosed fence dropped and reported, a longer fence restarting the block.
- **ansi-escapes for the clear-screen constants in `terminalCleanup.ts`**
  and **Node's `hasColors` for `resolveStreamColor`**
  (`packages/cli/src/runtime/platform/cliContext.ts`). Six constants
  against a dependency the CLI does not declare; `hasColors` reads an
  empty `FORCE_COLOR` as on and exists only on a TTY stream.
- **update-notifier, clipboardy, electron-log, `@octokit/rest`,
  hosted-git-info.** Each spawns or stores outside Effect, lacks the case
  the code handles (Homebrew, OSC 52, images, ETag polling), or is a new
  dependency for under forty lines.
- **One `Retry-After` reader for llm and the GitHub client.** The GitHub
  client reads seconds only; #15229 deletes it.

## The 2026-11-27 run

Two read-only sweeps (the harness, llm, the app and `supabase/functions/`;
the hosts, scripts and test support) over the code added since 2026-11-24
and the families again. No new family turned up hand-written; what landed
is one problem met twice, a scanner that disagreed with the app's own, and
the validation scripts #15229 had held.

Landed:

- **What a response body is, decided by substrings of its headers.**
  - The arXiv download (item 6) named its file from `Content-Disposition`,
    or from `includes('tar')` / `includes('gz')` / `includes('tex')` on the
    content type, and placement branched on that name's extension, while
    the tar extraction read the gzip magic number anyway.
    `placeSourceFiles` now reads the bytes: `%PDF`, the gzip magic, and
    `ustar` at offset 257 of the (decompressed) first block. The
    header-to-extension table, the `Content-Disposition` parse and the
    **content-disposition** dependency are gone: here the simpler design
    removes a package.
  - `web_fetch` tested `includes('html') || includes('xml')`, which is true
    of every Office type (`application/vnd.openxmlformats-…`), so a `.docx`
    went through the HTML-to-Markdown converter, and read the charset with
    a regular expression. Both come from `parseMIMEType` of **undici**
    ([npm](https://www.npmjs.com/package/undici), 8.13.1, published
    2026-11-20, already a harness dependency and the client the tool
    fetches with): the parser of the Fetch standard, which lower-cases the
    type, drops the parameters and unquotes the charset. Node's
    `util.MIMEType` stays declined (experimental on Node 22, and it throws
    on a malformed header where this returns `'failure'`).
- **The `annotate` program's `\criticize` scanner** removed every brace
  group after the macro and allowed no whitespace between groups, unlike
  `findBraceBalancedMacroCalls`, which the editor reads annotations with.
  It reads three groups. The program runs in the script sandbox, so it
  cannot import the app's scanner.
- **The validation scripts** (item 1 of the 2026-11-26 consolidation note).
  `validate-run.mjs` found a project store by listing `workspace-storage`
  in eight scenarios, polled with three deadline loops beside `waitFor`,
  and spawned `find` twice (`FIND.EXE` on Windows): `projectStore`,
  a `waitFor` that returns what its check found, and a recursive
  `readdirSync`. Not `fs.globSync`: its `**` skips hidden directories, so
  it never found the service logs under `home/.texra`. The
  provider key list, the fake key and the validation build were written in
  it and in `generate-golden-store.mjs`, and the node-pty loader in three
  scripts; `validationAgent.mjs` and `nodePtySpawnHelper.mjs` own them.
- **`glob` left `packages/cli/package.json`**: nothing in the CLI imports
  it (the harness and the app declare their own).

### Open after 2026-11-27

7. **The setup terminal's output is cut before its control sequences are
   stripped** (`packages/extension/src/frontend/setupTerminalRunner.ts`):
   `(read + chunk).slice(-N)` can cut inside a CSI sequence, and
   `stripVTControlCharacters` then leaves `[0m` at the head of the tail.
   Stripping each chunk first has the same fault at a chunk boundary, so
   the fix is a streaming stripper: the CLI has one
   (`packages/cli/src/tui/noColorOutput.ts`) that the extension cannot
   import. Needs an owner for that stripper below both hosts.
   - Taken on 2026-11-28 without a shared stripper: see that run below.
8. **`onDiskSize` in `scripts/verify-desktop.mjs`** recurses with
   `statSync`, which follows pnpm's sibling links: sizes are counted
   twice and a dependency cycle would not end. `scripts/walkFiles.mjs`
   with `lstatSync` is the replacement; the number the failure message
   prints changes.
   - Taken on 2026-11-28, in place: `walkFiles.mjs` is not the
     replacement, see that run below.
9. **`derive` in `generate-golden-store.mjs`** restates the harness's
   `callChildRunId` with `createHash`; the harness does not export it.
   - Taken on 2026-11-28 through the fixture bundle the script already
     loads the row codec from.
10. **The validation-model child environment** is still assembled at four
    sites in the two scripts (the fake keys, the switch, the flag path,
    `HARNESS_INTERNAL_VALIDATE_REQUEST_CONTEXT`); they differ in which
    keys are fake, so one owner needs that difference named first. The
    chat scenario's reply wait in `validate-run.mjs` keeps its own loop
    for the output tail in its failure message.
    **Landed 2026-11-27** for `validate-run.mjs` in the consolidation
    audit: `validationModelEnv` at its three sites, and the reply wait
    through `waitFor`; the golden store's copy is item 2 of
    [`2026-11-27-consolidation-and-natives-left-open.md`](2026-11-27-consolidation-and-natives-left-open.md).

### Checked and declined on 2026-11-27

- **`URLPattern` or a router for the `executions` path table**
  (`packages/harness/src/tools/ExecutionsTool.ts`, about 15 lines).
  `URLPattern` is not a Node 22 global.
- **`readDirectory({ recursive: true })` and `fs.cp` for the plugin digest
  walk and `copyPlugin`.** The walk skips `.git`, and the copy re-points a
  link inside the plugin, which `fs.cp` does not.
- **`pathToFileURL` for the SQLite URI filename** (`databaseLayer.ts`). It
  writes `file:///C:/…` and encodes more than the three characters SQLite
  reads.
- **`HttpClientResponse.filterStatusOk` in the trace viewer's bridge** and
  **`Effect.repeat` for two poll loops in test support**: four lines each,
  and the first changes the error text.
- **file-type for the arXiv sniff.** A new dependency for three magic
  numbers, and it cannot tell a gzipped tar from a gzipped file without the
  same decompress-and-look.

## The 2026-11-28 run

Three read-only sweeps (the harness and llm; the app and the GUI hosts;
the CLI, scripts, `supabase/functions/` and test support), reading
function bodies in the files changed since 2026-11-23 and in every file
with a character loop, an index cursor or many regular expressions. No
package swap turned up: the sixth run to find none above ten lines. What
the reading found is faults in the hand-written code itself, and those
landed.

Landed:

- **The history query's read check accepted any `EXPLAIN`**
  (`statementRefusal`, `packages/harness/src/agent/runtime/historyQuery/views.ts`).
  SQLite applies `PRAGMA query_only` when a statement is prepared,
  explained or not, so `EXPLAIN PRAGMA query_only = OFF` made the
  in-memory query store writable for the statements after it. An `EXPLAIN`
  is accepted only of a `SELECT`, `WITH` or `VALUES`. No builtin replaces
  the check: `node:sqlite` on Node 22 has no authorizer and no read-only
  statement flag.
- **Item 7, the setup terminal's tail.** Each chunk is stripped with
  `stripVTControlCharacters` as it arrives and a sequence the chunk began
  and did not end is held for the next one, so the limit counts visible
  text and no cut falls inside a sequence. One pattern finds the
  unfinished sequence; the CLI's stripper removes colour only and was not
  the shared owner the item asked for.
- **A file dropped on the desktop app had no path.** The drop handler
  read `File.path`, which Electron removed in version 32. The preload's
  bridge names it through `webUtils.getPathForFile` from **electron**
  ([npm](https://www.npmjs.com/package/electron), already the desktop's
  runtime).
- **Desktop shortcuts on a non-Latin layout.** A chord was matched on
  `event.key`; a key that reports a non-ASCII character is read from
  `event.code`, except under AltGr.
- **The Logs tab read the whole log file** on the main thread at every
  change to keep its last 160 KiB; it reads that tail.
- **`formatRelativeTime` said "4 quarters ago"** for a date in the
  previous year under 365 days back (`quarters < 4` is true of every past
  date).
- **A negative `Retry-After`** fell through to `Date.parse('-1')`, the
  year 2001, and gave a zero delay.
- **A plugin agent file starting with a byte order mark** was refused for
  having no frontmatter.
- **Item 8, `onDiskSize`**, decides from each `Dirent` and sizes files
  with `lstatSync`. Not `scripts/walkFiles.mjs`: on Node 22.23 a recursive
  `readdirSync` walks into linked directories (1786 of 1807 entries under
  one pnpm package's `node_modules` were reached through its links). None
  of the eight roots `walkFiles` reads holds a link today.
- **Item 9, the golden store's `derive`**, calls `callChildRunId` from
  `scripts/fixtures/rowCodec.ts`.

### Open after 2026-11-28

11. **`Select` reads raw escape sequences Ink 8 already names**
    (`rawSelectArrowDirection`, `isRawSelectEscChordInput`,
    `isRawSelectNavigationInput` in `packages/cli/src/tui/ui/Select.tsx`,
    17 lines and four uses). **ink** 8's key parser reads `ESC [ A`,
    `ESC O A` and their double-ESC forms as arrows and splits `ESC ESC x`
    into two events, so the first two can decide nothing through Ink's
    stdin. The third still matters for a double-ESC sequence Ink does not
    name: without it, Alt with an unrecognised function key would cancel
    the form. Needs keys tried in a real terminal, as item 5 does.
12. **Ctrl+Alt shortcuts under AltGr.** On a Windows layout where
    Ctrl+Alt is AltGr (German, Polish), Ctrl+Alt+E reports `€` and
    Ctrl+Alt+M `µ`, so Run Task and New Task do not answer. Matching those
    by physical key would take the characters away from someone typing
    them; other chords for the two commands is the owner's choice.

### Checked and declined on 2026-11-28

- **`gray-matter` for `splitFrontmatterFence`.** A new dependency of the
  published SDK, and the body must keep the file's bytes.
- **`Stream.fromReadableStream` for `pullStream`**
  (`packages/llm/src/api/transport.ts`). The abort-before-cancel order is
  the point.
- **`fileURLToPath` for `filePathOfFileUrl`.** The module is in the
  browser closure.
- **`readline.clearLine` for `CLEAR_LINE`**
  (`packages/cli/src/runtime/runProgressRenderer.ts`). It writes to the
  stream itself; the constant is joined into one write.
- **The window `resize` listener beside a `ResizeObserver`**
  (`TerminalOutput.ts`) and **the per-frame wait for `<body>`**
  (`waColorScheme.ts`): four lines each, and neither can be seen working
  without a webview.
- **`$CLAUDE_PLUGIN_ROOT` replaced as a prefix** (`expand`,
  `packages/harness/src/common/plugins/pluginHooks.ts`: `$CLAUDE_PLUGIN_ROOTS`
  becomes the root followed by `S`). That is how the format TeXRA reads
  these hooks from expands it.

## The 2026-11-30 run

Deno ran in this session (`npm install deno`, with `jsr.io` reachable), so
`supabase/functions/` was read and checked for the first time: `deno check`,
`deno lint` and `deno test` per function, as the CI job does. One read-only
sweep covered the sources changed since 2026-11-28, `ui/`, the terminal UI,
the desktop renderer and the trace viewer. That sweep found no package swap
above ten lines, the seventh run to find none; it found three faults.

Landed:

- **The GitHub App token exchange calls GitHub through `@octokit/request`**
  ([npm](https://www.npmjs.com/package/@octokit/request), 10.0.16 in the
  function's lockfile already, as a dependency of `@octokit/auth-app`).
  `githubApp.ts` wrote a fetch helper, its headers, an error class, three
  response interfaces and the encoding of every path and query value. The
  typed routes encode their parameters and a failed call throws
  `RequestError` (`@octokit/request-error`) with the status. Two things
  differ on the wire: the `Accept` header is octokit's
  `application/vnd.github.v3+json`, and the workflow path's slashes are
  sent as `%2F`, which the contents API reads the same (checked against
  this repository). One thing differs in the answer: a 404 from
  `@octokit/auth-app`'s own token request is now the same error class as
  a 404 from a lookup, so it reads as "the App is not installed" (403)
  where it was a 502.
- **Item 3, the device flow's encoding.** `randomBase64Url` and `sha256Hex`
  call `encodeBase64Url` and `encodeHex` of `jsr:@std/encoding` 1.0.11;
  the outputs were compared with the old helpers' over random input.
  `randomUserCode` is `customAlphabet` of **nanoid**
  ([npm](https://www.npmjs.com/package/nanoid), 6.0.2, no dependencies),
  which samples the alphabet without bias as the hand-written loop did.
- **On Windows the default pager lost the output** of `texra history` and
  `texra models` (`packages/cli/src/runtime/terminal/pager.ts`). `cmd`
  answers a missing `less` with an exit code that is not 126 or 127, so
  the launch was not read as failed and nothing was written. Windows has
  no default pager now; `$PAGER` is still honored there.
- **The desktop Logs tab's tail began inside a line**
  (`packages/desktop/src/main/desktopAppLog.ts`), so a path or a key cut
  by the read no longer matched the redaction patterns. The partial first
  line is dropped.
- **The label search opened a commented-out `\label`**
  (`packages/texra/src/controllers/session/workspaceFileOptions.ts`) when
  one stood above the definition.

### Open after 2026-11-30

Items 2, 5, 11 and 12 are unchanged.

### Checked and declined on 2026-11-30

- **Item 4, `hono/cors` for `_shared/cors.ts`.** Only `auth-device` is a
  Hono app. The shared handler also answers a disallowed origin with 403
  and a request without an `Origin` with `*`, neither of which the
  middleware does, so the origin function would stay.
- **`jsr:@std/html` for `escapeHtml` in `auth-bridge`.** The function has
  no import map today, and the helper is five replacements over three
  literal messages.
- **Effect `Schema` for the request bodies of `auth-device`**
  (`parseApprovalDecision`, the `typeof body?.x === 'string'` reads). The
  function does not load Effect, and each read is one line.
- **`formatRelativeTime` at a quarter or year boundary, the export file's
  UTC date and the 4000-unit cut in the terminal's input history.** Each is
  under ten lines and arguably what the code means.

## The 2026-12-03 run

Three read-only sweeps (the harness and llm; the app and the GUI hosts; the
CLI, scripts, `supabase/functions/` and test support), reading function
bodies in what changed since 2026-11-30 and in the larger files again. The
code added since then is refactoring and holds nothing hand-written. What
turned up comes from the **effect** 4.2.0 bump of 2026-12-02
([npm](https://www.npmjs.com/package/effect), published 2026-12-02), whose
new modules cover two packages the harness installed, and from four faults
in hand-written code. npm's download counts could not be read
(`api.npmjs.org` is outside the session's network policy).

Landed:

- **The gitignore matcher reads its rules with `IgnoreFile.gitignore` and
  `PathFilter`** (new in effect 4.2, marked experimental and unstable), and
  the **ignore** package ([npm](https://www.npmjs.com/package/ignore)) left
  the harness, which had one use of it. Compared over 53 paths against 26
  rules in two layered files, the two agree except on case: `ignore` matched
  without regard to case, and Effect matches as git does with
  `core.ignorecase` off. On macOS and Windows, where git sets it on, a rule
  `dist/` no longer hides `Dist/`.
- **The glob tool applied the workspace's rules from the wrong directory.**
  It tested a path relative to the call's working directory, so for a child
  working in `pkg/` the rule `/dist` hid `pkg/dist` and `pkg/build/` hid
  nothing. `GitignoreMatcher.ignores` takes an absolute path and relates it
  to the workspace root the matcher was built for; the type is on the plugin
  surface.
- **YAML in the harness is Effect's `Yaml`** (`effect/encoding`; `stringify`
  is new in 4.2, the module is marked unstable), and the **yaml** package
  ([npm](https://www.npmjs.com/package/yaml)) left the harness; the desktop
  build script keeps its own. `safeParseYaml` was `Yaml.parse` under another
  name and is deleted. The two parsers gave the same value for the
  frontmatter of the 26 skill and agent files in this checkout and for 14
  written cases (block and folded scalars, flow lists, anchors, quoting,
  numbers, CRLF line ends), and both refused the same three; the wording of
  a parse error differs. A transcript payload is written without folding a
  long string at 80 columns, and a string that reads as a YAML 1.1 boolean
  or date is quoted.
- **A prime in a fragment latexdiff cut out became a literal `1`**
  (`DIF_MATH_FRAGMENTS`, `packages/texra/src/latex/latexdiff.ts`): `$$` in a
  replacement string is a dollar sign, so `\DIFdel{'_0)}` was rewritten to
  `\DIFdel{$1_0$}`.
- **The diff restored a commented-out `\bibliography`** when one followed
  text on its line. The edited source is read through the comment stripper
  of `latexParsingUtils.ts`, now a function of the text.
- **The status line of `texra run` wrapped and left a row behind at every
  repaint** when the run's description was long: only a child's description
  was fitted to the width. The whole line is cut with `cli-truncate`, as the
  rest of the terminal's text is, and the run's description loses line
  breaks and control sequences.
- **The GLM limit sort compared two entries without a reset time as each
  less than the other** (`classifyGlmLimits`,
  `packages/llm/src/providers/planUsage.ts`), which reversed them. It is
  `Arr.sort` over `Order.mapInput`.
- **Paste chips are expanded and renumbered by a `replaceAll` callback**
  (`packages/cli/src/chat/tui/input/draftAttachments.ts`) in place of two
  loops that spliced by offset from the end.

### Open after 2026-12-03

Items 2, 5, 11 and 12 are unchanged.

13. **The glob tool on `FileSystem.glob`** (new in effect 4.2:
    `glob(input: PathFilter.Input, { root })`). `packages/harness/src/tools/glob.ts`
    builds a walker from the **glob** package, checks its compiled
    alternatives with `globEscape`
    (`packages/harness/src/utils/files/rootedFileSystem.ts`, 35 lines) and
    filters ignored paths after the walk, so `node_modules` is listed and
    then dropped. `PathFilter.restrict(PathFilter.select(pattern), rules)`
    would skip ignored directories during the walk, delete `globEscape` and
    take `glob` out of the published SDK (the app keeps its own). It changes
    what a model's pattern means: Effect's globs have no extglobs and match
    case on every platform, where `glob` ignores case on macOS and Windows;
    a `..` segment makes the effect die, so a check before the call stays;
    and the rules for following links differ. Needs a yes, and the tool's
    outputs compared on a real project.
    - Taken on 2026-12-04: see that run below.

### Checked and declined on 2026-12-03

- **`String.hasNonWhitespace` (effect 4.2)** for about twelve
  `.trim() !== ''` tests: no shorter at any site.
- **`HttpClient.retryAfterAtMost`** for llm's `retryAfterMsOf`: it reads an
  SDK's `Headers`, not an `HttpClient` response.
- **`Completions.generate`, `TerminalCapabilities` and `Prompt.Confirm`
  (`effect/cli`)**: static completion scripts only; one colour verdict where
  the CLI decides per stream, read before any runtime exists; a prompt that
  draws its own interface.
- **Ink 8's `useAnimation` for `useLiveNowMs`.** Its frames count from each
  subscriber's start, and the status bar, the confirm card and the subagent
  list share one clock in phase.
- **`onTestFinished` for `useTempDirs`.** About sixty call sites to save ten
  lines, and it cannot be called from `beforeEach`.
- **The TikZ picture suffix past the 26th picture of one figure**
  (`String.fromCharCode(97 + index)`,
  `packages/texra/src/latex/tikzPictures.ts`): it runs into `{`. No figure
  has that many.
- **A zip library for the `unzip` spawn in `scripts/verify-vsix-contents.mjs`,
  `re-actors/alls-green` for the three workflow gates, an edit-distance
  package for `editDistance.ts`**: none is a root dependency, and each
  replaces under fifteen lines.

## The 2026-12-04 run

One read-only sweep over what changed since 2026-12-02 and over every
source file with a character loop, an index cursor, a built regular
expression or a hand-written comparator. It found no package swap, the
ninth run to find none above ten lines; it found one fault. The run's work
is item 13. npm's download counts could not be read (`api.npmjs.org` is
outside the session's network policy).

Landed:

- **Item 13, the glob tool on `FileSystem.glob`**
  ([effect](https://www.npmjs.com/package/effect) 4.2.0, published
  2026-12-02), and the **glob** package
  ([npm](https://www.npmjs.com/package/glob), 15.0.0) left the harness; the
  app keeps its own for `hasMagic` and the synchronous lookup of install
  directories. `GitignoreMatcher.select` returns the filter and root the
  walk takes: inside the workspace the pattern is an include rule scoped to
  the search directory, restricted by the ignore rules and rooted at the
  workspace, so an ignored directory is never entered. `globEscape` is
  deleted: `PathFilter.include` refuses an absolute pattern and a `..`
  segment in any brace alternative, escaped or not, and a wildcard only
  meets names a directory listing returns. `GitignoreMatcher.ignores`, whose
  one caller was the post-walk filter, is gone with its file-or-directory
  double test: the walk knows each entry's type, so `dist/` no longer hides
  a file named `dist`.
  - Compared with the old walker over this checkout, 30 patterns from the
    root and from three subdirectories (`**`, `**/*.{ts,tsx}`, `**/`,
    `**/.*`, bracket classes, escapes, `./` and `//` forms, ignored
    targets), and over a directory of links (a link to a directory named
    literally, by `*` and under `**`; a link to a file; a broken link): the
    same paths in every case. `**` over the checkout took 51 ms against
    592 ms.
  - What changed: extended groups (`@(a|b)`, `!(a)`, `+(a)`, and `*(…|…)` /
    `?(…|…)`) are answered with an error that says to write braces, where
    Effect would read them as text and find nothing; `report*(1).pdf` is now
    a wildcard before a parenthesis. Wildcards match case on every platform,
    where `glob` ignored it on macOS and Windows.
- **A plugin placeholder was replaced through a replacement pattern.**
  `${CLAUDE_PLUGIN_ROOT}`, `${CLAUDE_PROJECT_DIR}` and
  `${CLAUDE_PLUGIN_DATA}` were substituted with `replaceAll(name, path)`,
  which reads `$$`, `$&`, `` $` `` and `$'` in the path: a hook of a project
  in `/work/cost$$` ran `/work/cost$/run.sh`. The three sites
  (`expand` and the shell-form pin in `pluginHooks.ts`, `expandRoot` in
  `pluginManifest.ts`) pass a function, as `fileEditFlow.ts` does.
- **A folded turn's edits are split from the rest in one pass**
  (`packages/texra/src/ui/progress/turnLayout.ts`), where each entry was
  looked up in the list of edits at every render.

### Open after 2026-12-04

Items 2, 5, 11 and 12 are unchanged. Nine runs have read this theme; what
is left waits on a decision (2, 12) or a real terminal (5, 11).

### Checked and declined on 2026-12-04

- **`FileSystem.glob` for the app's two uses of `glob`**
  (`packages/texra/src/controllers/session/taskFiles.ts`,
  `packages/texra/src/platform/defaults/commandDirs.ts`). The first needs
  `hasMagic` and `windowsPathsNoEscape`, declined on 2026-11-15; the second
  runs synchronously while the process layer is built.
- **A function replacement for the scrubbed URL in `uiHosts.ts` and the
  restored `\bibliography` in `latexdiff.ts`.** The first inserts a URL
  origin, which holds no `$`; the second inserts a `\bibliography{…}`
  command read from the source, whose names hold none in practice.

## The 2026-12-05 run

Three read-only sweeps (the harness and llm; the app and the GUI hosts; the
CLI, scripts, `supabase/functions/` and test support), reading for a wrong
result on a concrete input as much as for a package. No package swap turned
up, the tenth run to find none above ten lines. The run closed the oldest
open package proposal by running its spike, and fixed eleven faults in
hand-written code. npm's download counts could not be read
(`api.npmjs.org` is outside the session's network policy).

Refused, with the spike it asked for:

- **`@unified-latex/unified-latex-util-parse` for the LaTeX readers**
  ([npm](https://www.npmjs.com/package/@unified-latex/unified-latex-util-parse),
  1.8.4, published 2026-04-03), the note of 2026-11-14, now deleted and
  recorded as `LATEX-unified-latex-parser` in
  `.agents/docs/refuted-candidates.json`. It installs 35 packages and adds
  242 kB minified. A 1.6 MB source with 10,000 `\criticize` calls parsed in
  15.0 s against the scanner's 6 ms, and the scanner runs at every edit. An
  argument node has no position. Over fifteen cases the spans agree on
  eleven; the parser is right on three the scanner gets wrong (a
  commented-out call, a call inside `\verb`, a brace inside a comment) and
  wrong on one (two groups and a bare word read as three arguments).

Landed:

- **A skill's directory was inserted as a replacement pattern**
  (`formatRuntimeSkillActivation`,
  `packages/harness/src/skills/runtimeSkills.ts`): the fourth site of the
  fault fixed on 2026-12-04. A skill in `/srv/cost$$/x` was told its files
  are in `/srv/cost$/x`.
- **cmd.exe escaping doubled one backslash of a run**
  (`packages/harness/src/utils/system/windowsCommandLine.ts`). The two
  patterns were copied from **cross-spawn** 7.0.6
  ([npm](https://www.npmjs.com/package/cross-spawn)), where a lazy capture
  inside a lookahead always holds a single backslash: `a\\"b` left four
  backslashes before the quote, which then ends the argument, and `x\\`
  left three, which escapes the closing quote. One pattern doubles the
  whole run, anchored at its head so the scan stays linear. The package has
  the same fault, so taking it (declined on 2026-11-23) would not have
  helped.
- **A session label kept a closing quote** when the model wrote
  `"Fixing the parser".`: quotes were removed before the period.
- **A union inside an `allOf` was printed without parentheses** in a tool's
  declaration (`typeOf`, `packages/harness/src/tools/codemode/declarations.ts`):
  `A | B & C` reads as `A | (B & C)`.
- **A `\ref`, `\cref` or `\eqref` inside math showed as
  `@@LATEX−REF−0@@`** in the progress view. The reference is set aside as a
  placeholder before markdown-it parses, and KaTeX typeset the placeholder
  one character at a time, so nothing restored it. A math token gets the
  command back before it renders, and three KaTeX macros print the label.
- **latexdiff's blank-line repair in `align` did not match CRLF output**
  (`DIF_MARKUP_FIXES`, `packages/texra/src/latex/latexdiff.ts`).
- **A TikZ figure's label named its file as written**
  (`createStandalone`, `packages/texra/src/latex/tikzPictures.ts`):
  `fig/overview` failed the whole command, and `fig:overview` names a
  stream of the file `fig` on Windows. Characters outside letters, digits,
  `.`, `-` and `_` become `_`, so the files of `fig:overview` are now
  `fig_overview.tex` and `.pdf` on every platform.
- **The plan usage chip rounded to 100% and 0%**, which
  `subscriptionQuotaUsed` rules out for a window not used up or just
  started.
- **An approval printed the control characters of what it asked about.**
  The headless prompt gave a command, a question or a diff to readline as
  written: after `\r` and an erase sequence the line a person approved was
  not the command that ran. In the TUI, Ink 8 removes cursor and erase
  sequences and prints an OSC sequence, so the part of a command inside one
  was not shown. `visibleControlText` writes each control character out
  (`\x1b`); removing a sequence, as `safeTerminalText` does, would hide the
  same text.
- **The API report's export order followed the machine's locale**
  (`scripts/check-api-report.mjs`): under `LANG=cs_CZ` the committed reports
  read as changed. It names `en`, which is the order they are in.
- **Two doc gates**: `check-proposal-status.mjs` missed a frontmatter
  `status:` in a CRLF checkout (the closing `---` was compared untrimmed),
  and `docs/scripts/check-root-docs.mjs` read the names of Markdown files
  under `docs/node_modules`.

### Open after 2026-12-05

Items 2, 5, 11 and 12 are unchanged.

14. **The other request cards print an OSC sequence too.** The bash card is
    fixed; the question card (`UserQuestion.tsx`: the question, its context,
    an option's label and description), the plugin trust review, a plan's
    objective, an agent proposal, the retry card's error, the subagent list's
    description and the resume list's title take text a model or a plugin
    wrote and reach Ink without `safeTerminalText`. None of them hides what
    is approved as the bash card did, but `ESC ] 52` writes the clipboard on
    a terminal that allows it. `ScrollableModalText` cannot clean its text:
    the reader pane passes it styled text. The owner is where a request's
    payload becomes card text; an option's label is also the value the
    answer returns, so the payload itself must stay as it is.
15. **markdown-it-texmath inserts KaTeX's output as a replacement pattern**
    (`rule.tmpl.replace(/\$1/, …)`, version 1.0.0): a `$&` or `$1` in the
    rendered HTML is read as one. KaTeX's output for `\$\&` holds no such
    pair today. It is the package's own line; report it upstream if a case
    turns up.

### Checked and declined on 2026-12-05

- **Item 2 again, acorn for `readDeclarations`.** One more reason against:
  the header reader accepts strictly less than any engine, and a parser
  would refuse or accept a file by acorn's grammar where the script sandbox
  runs QuickJS's. Still the owner's call.
- **A comment-aware `findBraceBalancedMacroCalls`.** The spike's three
  differences are real, but the `annotate` program writes each annotation
  into compiled text, and a commented-out one is decorated, not acted on.
- **A trailing dot in a blocked sign-up domain**
  (`supabase/functions/before-user-created/emailPolicy.ts`): whether such an
  address passes the checks before this one was not established.
- **A quote in the path of `VACUUM INTO`** in two test-support files: a
  temporary directory under a user name with an apostrophe.

## The 2026-12-06 run

The eleventh read. Three read-only sweeps (the harness and llm; the app, the
extension, the desktop app and the trace viewer; the CLI, the scripts and
`supabase/functions/`) looked at the families the earlier runs had not
named: header and URL handling, truncation, placeholder expansion, code
fences, environment flags, clipboard, list filtering, editor saves. No
package replaces anything: the one new candidate, **minisearch**
([npm](https://www.npmjs.com/package/minisearch)) for the 65-line BM25
ranker in `packages/harness/src/tools/codemode/discovery.ts`, is declined
below. npm's download counts could again not be read.

Landed:

- **A code fence has one owner.** `fencedBlock`
  (`packages/harness/src/utils/text/stringUtils.ts`, moved from the chat
  export) opens a fence longer than any backtick run in its body. The note
  a tool result carries about a person's adjustments wrapped the diff in a
  fixed three-backtick fence, so the diff of a Markdown file ended the
  block at its first fence; the script tool's declarations block did the
  same with a tool description that holds one.
- **`CI=false` and `CI=0` are not CI**
  (`packages/cli/src/runtime/platform/cliContext.ts`): the flag was
  `Boolean(process.env.CI)`, so a devcontainer that sets `CI=false` got
  the headless mode for a bare `texra` and no update check. `CI` and
  `FORCE_COLOR` are read through `envFlag`, which also makes
  `FORCE_COLOR=off` mean off; the second copy of the off spellings is
  deleted.
- **An editor save keeps a file's CRLF line endings**
  (`packages/texra/src/controllers/session/projectFileWrite.ts`). The desktop
  editor reads a file with its line endings as LF and saved its buffer as
  it was, so one save rewrote every line of a CRLF file.
- **A memory index of one long line is cut between characters**
  (`packages/harness/src/agent/memory/memoryLayout.ts`): the cut at the
  bound could leave half a surrogate pair in the system text, which some
  providers refuse.
- **`web_fetch` reads the scheme from the parsed URL**, so `HTTPS://…`
  passes as its redirects already did.
- **A hook's `$CLAUDE_PROJECT_DIR` is not matched inside a longer name**
  (`packages/harness/src/common/plugins/pluginHooks.ts`):
  `$CLAUDE_PROJECT_DIR_OLD` was expanded as the project directory
  followed by `_OLD`.
- **List filters lowercase by one rule** (`matchesQuery`,
  `packages/texra/src/ui/wa/listInteraction.ts`): under a Turkish locale
  `toLocaleLowerCase` turned the `I` of a typed "OpenAI" into `ı`, which no
  label holds.
- **A webview attribute is written through a function**
  (`BundledViewContentProvider.ts`): the session key is a storage path,
  and a `$&` in it was read as a replacement pattern. The fifth site of
  this fault.
- **The prompt an agent CLI's delivery echoes is cut at a character**
  (`agentCliShared.ts`), with `truncateWithEllipsis`.

### Open after 2026-12-06

Items 2, 5, 11, 12 and 15 are unchanged.

14. Corrected. Ink 8 was run with each sequence in a `<Text>`: it drops
    OSC 0, 52 and 1337, DCS and APC, and an unterminated OSC with the text
    after it. Only an OSC 8 hyperlink reaches the terminal, so a card can
    show a link whose text names another address than its target; nothing
    writes the clipboard. The TUI itself puts no OSC through Ink, so
    dropping OSC in the vendored patch's `sanitize-ansi.js` would close it
    in one place, against one more hunk to carry across Ink releases.
15. **A self-hosted Overleaf URL on `http:` is cloned over `https:`**
    (`parseLatexGitUrl` accepts both; `overleafGitClone` in
    `packages/texra/src/latex/overleafProject.ts` writes `https://` and
    `protocol=https`). Either the remote carries its protocol, which sends
    the token in the clear to anything but localhost, or `http:` is
    refused with a message. The owner's choice.
16. **The sign-in link's copy key tries only `wl-copy` on Linux**
    (`copyToClipboard`, `packages/cli/src/chat/tui/commands/slashForms.tsx`),
    where the image reader beside it falls back to `xclip`. On X11 in a
    terminal without OSC 52 nothing is copied. **clipboardy**
    ([npm](https://www.npmjs.com/package/clipboardy)) covers it and
    Windows' code page; a second entry in the tool list covers X11 alone.
17. **Two doc gates track a fence by its first three backticks**
    (`stripFencedBlocks` in `scripts/check-guidance-refs.mjs`, `headings`
    in `scripts/check-proposal-status.mjs`): a four-backtick block holding
    a three-backtick example flips the state. No scanned file has one.
18. **A chat export's file name is dated in UTC and its header in local
    time** (`chatExport/filenames.ts`, `formatSpec.ts`), so an evening
    export west of Greenwich is named for the next day.

### Checked and declined on 2026-12-06

- **minisearch for `searchTools`.** A new dependency of the published SDK
  for 65 lines with no fault; the ranking would change.
- **`Order.String` for the `localeCompare` listings.** Found again by two
  sweeps; it is the decision recorded in
  [`2026-12-04-audit-near-exhausted-and-string-order-decision.md`](2026-12-04-audit-near-exhausted-and-string-order-decision.md).
  One site there is not a listing: `RunWorkspaceFilesSchema`
  (`packages/harness/src/shared/schemas/runRecords.ts`) sorts the paths a
  record stores, so their order differs by machine.
- **A surrogate-safe cut for the streamed tool output cap and the two
  logger caps.** The first is transient card text and the log sinks encode
  a lone surrogate as U+FFFD on write.
- **`util.parseArgs` for `/login`'s two flags**
  (`packages/cli/src/runtime/models/loginOptions.ts`): fifteen lines, no
  fault.

## The provider SDK bump on 2026-12-06

`openai` 7.66.0 to 7.71.0, `@anthropic-ai/sdk` 1.15.0 to 1.17.0,
`@google/genai` 3.6.1 to 3.7.0, `@openai/codex-sdk` to 0.174 and
`@anthropic-ai/claude-agent-sdk` to 0.3.337; Effect was already at 4.2.0.
Each release's notes were read against `packages/llm/src`.

### Open after the bump

19. **The SDK's Responses WebSocket client for
    `packages/llm/src/api/openaiResponsesWebSocket.ts`.** `openai` ships
    `ResponsesWS` (`openai/resources/responses/ws`) over the same `ws`
    package. Ours is about 370 lines on Effect's `Socket`: one connection
    per binding replaced after 55 minutes, a semaphore for one turn at a
    time, typed `ModelError`s, and a retry with a refreshed ChatGPT session
    token (`authorized`). `ResponsesWS` is an event emitter with its own
    reconnect and send queue, built from an `OpenAI` client and its API
    key. Taking it means turning its reconnect off (the harness retries
    over rows), passing the session token through its socket hook, and
    wrapping its async iterator in a scoped stream, so the deletion is
    smaller than the file. It needs a run against OpenAI with a key and
    with a ChatGPT session before it lands, and the transport is
    experimental and off by default.

### Checked and declined after the bump

- **Anthropic's retry of a connection dropped mid-response (1.17).** Every
  adapter sets `maxRetries: 0`: a turn retries in `ModelInvoker.invoke`
  over its rows, so the SDK's retry stays off.
- **Anthropic's error message instead of the response body (1.17) for
  `serializes` in `failureReply.ts`.** The OpenAI and Google SDKs still
  build a message from the body when it has no `message`, and the
  Responses WebSocket's frames go through the same reading.

## The 2026-12-07 run

The twelfth read. Three read-only sweeps (the harness and llm; the app, the
extension, the desktop app and the trace viewer; the CLI, the scripts,
`supabase/functions/` and the workflows) over what changed since
2026-12-06, which is refactoring and patch bumps with no new export that
covers hand-written code, and over the families read least: cuts of text a
model is sent, paths and case on Windows, pasted text, caret columns,
placeholders put back into finished markup, URL forms, keyboard layouts. No
package replaces anything, the twelfth run to find none; the run fixed
fourteen faults in hand-written code and took open items 16, 17 and 18.
npm's download counts could again not be read.

Landed:

- **Item 16, the sign-in link's copy** tries `wl-copy` and then `xclip`
  on Linux, as the image paste reads them. A second entry in the tool
  list, not **clipboardy**: the text copied is a URL, which Windows' code
  page cannot change, so the package would cover nothing more.
- **Item 17, the doc gates' fences.** `blankFencedLines`
  (`scripts/markdownFences.mjs`) closes a block at a line of at least as
  many of the character that opened it, for both gates.
- **Item 18, a chat export's file name** is dated in local time, as its
  header is.
- **A conversation page was cut inside a surrogate pair**
  (`packages/harness/src/shared/transcript/conversationFormat.ts`): the
  500- and 100-unit cuts of the text the executions tool sends a model, and
  the stored start of a failed hook's stderr, cut with `appendHead`.
- **A history query failed on an integer past 2^53.** `node:sqlite` throws
  on one read as a number, so the model was told SQLite rejected the query;
  the statement reads bigints and such a value is returned as its digits.
- **`~/dir` in a plugin install was not the home directory on Windows**
  (`parsePluginOrigin`): only `~\` was expanded.
- **A drive path is redacted in any case**
  (`packages/harness/src/logger/redaction.ts`): PowerShell keeps the case a
  person typed in `cd`, so the working directory and the home directory can
  differ in case and the diagnostics kept the path.
- **A pasted line break is LF in the terminal's draft.** Most terminals
  send a pasted newline as CR and Ink prints no CR: two pasted lines showed
  as one, and the prompt and a paste chip's content kept the CR.
- **Up and down keep the display column** in a multi-line draft
  (`verticalCursorMove`), where they kept the count of code units.
- **A `<code>` element's character references are decoded in the
  terminal** (`codeSpan`, `packages/cli/src/chat/tui/render/ansiMarkdown.ts`):
  `<code>Vec&lt;T&gt;</code>` printed the references.
- **`texra tasks list` prints a title on one line** without control
  characters, as `texra history` prints a description.
- **A `\ref` set aside before rendering was put back as markup inside an
  attribute or a code block** (`katexHtmlProcessor.ts`): an image's
  alternative text or a link's address holding one broke its tag, and the
  highlighter split the placeholder, which then showed. The command is put
  back as written in code, alternative text and attribute values, as it
  already was in math.
- **A click on `\cref{a,b}` opens the first label**, where it searched for
  a label named `a,b`.
- **An arXiv URL with a query, a fragment or a closing slash is read**
  (`normaliseArxivIdentifier`): `…/abs/2404.12175?context=cs`, the form
  arXiv's listings link, was refused.
- **A request card's Y, N and A answer on a non-Latin layout**: the card
  reads the key through `latinKey`, moved from the desktop's chord matcher
  to `packages/texra/src/ui/wa/keyActivation.ts`.

### Open after 2026-12-07

Items 2, 5, 12, 14 (the link whose text names another address), 15 (both:
markdown-it-texmath's replacement pattern and the `http:` Overleaf URL) and
19 are unchanged. Item 11 is closed: `Select` reads Ink's `key` only now.

20. **The desktop update check may never see a preview release.**
    `packages/desktop/src/main/desktopUpdateChecker.ts` reads
    `/releases/latest`, which GitHub answers with the newest release that
    is not a prerelease, and `.github/workflows/desktop-package.yml`
    publishes a preview version as one. If every desktop release so far is
    a prerelease the request is a 404 and a preview is never offered its
    successor. Not checked: the releases repository is outside this
    session's access. If so, read `/releases` and take the highest by
    `SemVer`, as `updateCheck.ts` compares.

### Checked and declined on 2026-12-07

- **A JSON error reply whose content type is not lowercase**
  (`packages/llm/src/api/openaiResponses.ts`): no provider is known to send
  `Application/JSON` or `application/problem+json` on this route.
- **`bearerToken` matching `Bearer ` by case**
  (`supabase/functions/`), **`parseGitHubSlug` on `GitHub.com`** and
  **`gitignoreWithTexra` on a CRLF file**: each caller is TeXRA's own
  client or the case is rare, and each is under five lines.
- **lit's `classMap` for four class strings** and **`lru-cache`'s
  `maxEntrySize` in the markdown cache**: two lines each.
- **The number field's float step** (`settingsSection.ts`): the steps in
  use are 0.5 and 1, which are exact.

## The 2026-12-09 run

The thirteenth read. Since 2026-12-07 the tree changed by refactoring and
one dependency removal (`which` from the app); no bump added an export that
covers hand-written code, and a sweep of the retry, cache, timer and escape
families found each already on Effect, a builtin or an installed package.
No package replaces anything, the thirteenth run to find none. npm's
download counts could again not be read.

Landed:

- **Item 14, an OSC 8 hyperlink in model text.** Ink 8 run with each
  sequence in a `<Text>` printed `ESC ] 8 ; ; https://evil.example BEL
  https://good.example ESC ] 8 ; ; BEL` unchanged, and dropped OSC 0 and 52.
  The vendored patch's `sanitize-ansi.js` now drops every OSC token: the
  TUI writes its own OSC (title, notifications, clipboard, iTerm progress)
  straight to the terminal, never through Ink, so nothing it shows loses a
  sequence. Run again, the link prints as its text alone. One hunk to carry
  across Ink releases, in place of cleaning text at each card.

### Open after 2026-12-09

Items 2, 5, 12, 15 (both), 19 and 20 are unchanged. Item 14 is closed.

## The 2026-12-11 run

The fourteenth read. Since 2026-12-09 the tree changed by refactoring and
two patch bumps (`glob`, the formatter and linter), neither with a new
export. Three read-only sweeps (the harness and llm; the app, the extension,
the desktop app and the trace viewer; the CLI, the scripts,
`supabase/functions/`, the workflows and test support) read function bodies
for a wrong result on a concrete input in the families read least: time and
number parsing, comparators, column widths, input chunks, argument
scanning, shell quoting, file naming. No package replaces anything, the
fourteenth run to find none; the run fixed seven faults in hand-written
code. npm's download counts could again not be read.

Landed:

- **A background command's delivery repeated up to 1,000 characters**
  (`bashResultDelivery`, `packages/harness/src/tools/bashDelivery.ts`). For
  a stream of 12,001 to 13,000 characters the head block was shown and the
  preview was cut from the last 12,000 characters of head and tail joined,
  which begin inside the head. The preview is cut from the tail alone once
  the stream outgrows the tail window.
- **`texra history` printed stored text with its control sequences**
  (`packages/cli/src/runtime/history.ts`): a run's title in the listing,
  and its description, report and messages in `history show`, which is
  never paged. A description holding an OSC 8 hyperlink showed as a link to
  another address, the case closed in the TUI on 2026-12-09, and `ESC [ 2 J`
  cleared the screen. Both text forms go through `safeTerminalText`, as
  `texra tasks list` does; the JSON forms are unchanged. In `history show`
  a tab now prints as two spaces, as in every other text the CLI prints.
- **`texra -s ./skills --resume <id>` refused `--resume`**
  (`expandRootShortcuts`, `packages/cli/src/commands/root.ts`). The scan
  skipped the value of a global flag only, so the value of the root's own
  `--source` was read as a command name. The skip set is read from the
  root command's flags too.
- **A hook run by `python3.12 -m mod` was reviewed as a pinned program**
  (`pinHook`, `packages/harness/src/common/plugins/pluginHooks.ts`): the
  interpreter and launcher names were compared with the program's base
  name as written, so a versioned name (`python3.12`, `node22`) or a
  Windows one (`node.exe`, `npx.cmd`) was neither. The name is compared
  without its extension and trailing version.
- **A GLM key was not redacted** (`packages/llm/src/providers/providerPlugins.ts`).
  The provider declared the `sk-` shape; BigModel and Z.ai issue an id and
  a secret joined by a dot, which no pattern matched, and the plan usage
  request sends the key without `Bearer`. The shape is 32 hexadecimal
  digits, a dot and at least 12 letters or digits: the dot form is in the
  provider's documentation, the lengths are from keys seen and were not
  checked against a new one.
- **Two TikZ pictures were written to one file**
  (`compileTikzPictures`, `packages/texra/src/latex/tikzPictures.ts`). The
  check for names that come out the same read the label's stem, before the
  letter a figure with several pictures adds: the first picture under
  `fig:res` and the one under `fig:res_a` were both `fig_res_a.tex`. The
  check reads each file's whole name.
- **A chat export's file name had an empty part** for a label with no ASCII
  letter or digit: `texra-chat-2026-12-11--model.md`.

### Open after 2026-12-11

Items 2, 5, 12, 15 (both), 19 and 20 are unchanged.

21. **MiniMax and Meta also declare the `sk-` key shape**
    (`SK_KEYS`, `packages/llm/src/providers/providerPlugins.ts`). Whether
    either issues a key of another shape was not established.

### Checked and declined on 2026-12-11

- **An empty `NO_COLOR=` turns colour off** (`resolveStreamColor`): the
  comment says any value on purpose.
- **A project folder listed twice for two cases of a drive letter**
  (`agentHistoryProjects.ts`) and **a file and a directory of one name in
  the review tree** (`editorTree.ts`): no writer was shown to produce
  either.
- **`formatCompactDuration` prints `1h 5s`** for an hour and five seconds:
  exact.

## The 2026-12-12 run

The fifteenth read. Since 2026-12-11 the tree changed by refactoring, two
features (the ChatGPT and Grok subscription refresh, one child-process
runner) and patch bumps of the provider SDKs, llm-zoo and Vite, none with a
new export that covers hand-written code. Three read-only sweeps (the
harness and llm; the app, the extension, the desktop app and the trace
viewer; the CLI, the scripts, `supabase/functions/`, the workflows and test
support) read function bodies again. No package replaces anything, the
fifteenth run to find none; one finding is the reverse, a package that was
installed and wired so that it did nothing. npm's download counts could
again not be read (`api.npmjs.org`); `registry.npmjs.org` answers.

Landed:

- **Item 20, and the CLI with it: a preview build was never offered the
  next preview.** The CLI read the npm `latest` dist-tag and the desktop
  app GitHub's `/releases/latest`, which never names a pre-release. The
  registry on this date: `latest` is `1.0.0-preview.4` and `preview` is
  `1.0.0-preview.7`, so a build of preview 5 or 6 was told nothing. Each
  check now reads every published version (the CLI all dist-tags, from
  `/-/package/@texra-ai/cli/dist-tags`; the desktop app the 20 newest
  releases) and one rule in `updateCheck.ts` (`newestFor`) picks what a
  build is offered: the highest newer version, a preview only for a build
  that is itself one. The CLI installs the version it offers by number
  (`@texra-ai/cli@1.0.0-preview.7`), the parsed version printed again, so
  the line installs what the prompt says whichever tag published it. A
  stable build is no longer offered a preview that `latest` points at.
- **The grep tool lost a line's indentation when it searched one file**
  (`packages/harness/src/tools/grep.ts`). With one file ripgrep prints no
  path, so the output began with the file's text: the first line was
  trimmed with the command's output, and a blank context line was dropped
  with the empty lines. `--with-filename` on every call.
- **A hook whose code flag carries its value was reviewed as a pinned
  program** (`pinHook`): `node --import=tsx hook.ts` and `python3 -mpkg x`
  were compared with the flag list word for word, where `--import tsx` and
  `-m pkg` are dynamic. The flag's name is read before `=`, and a short
  flag by its first letter, so `sh -eu script` is reviewed as dynamic too.
- **The zsh completion completed nothing past the first word of a
  command** (`completionZsh.ts`). The word being typed was read as part of
  the command (`texra models sh<TAB>` matched nothing), the command's
  words were not dropped before `_arguments`, so `completion`'s shell and
  `models show`'s model were never offered, and a file or directory flag
  had no action. The script takes the longest command the finished words
  name, at any depth, shifts those words away, and uses `_files` and
  `_directories`. No zsh in the session: the generated script was read,
  not run.
- **Dragging a row in the launcher's file lists did nothing**
  (`SortableController`, `FileSelectGroup`). **sortablejs**
  ([npm](https://www.npmjs.com/package/sortablejs), 1.15.7) was bound to
  the list's container, whose one child is the list, so the whole list was
  the draggable and the order patched was the one it had; the guide says
  "Drag a row to reorder files". It is bound to the rows' parent, again
  when that element is rendered anew, and the dragged row is put back so
  lit renders the new order. Run in Chromium before and after: three files,
  the third dragged to the top, then the arrow buttons.

### Open after 2026-12-12

Items 2, 5, 12, 15 (both), 19 and 21 are unchanged. Item 20 is closed.

22. **The grep tool counts lines as matches.** With `-C 1` one hit reads
    "Found 3 of 3 matches", and `offset` / `head_limit` page over context
    lines and `--` separators. Counting matches means reading ripgrep's
    `--json`; the wording alone is the smaller change.
23. **The LaTeX chat export under pdflatex**
    (`chatExport/latexSpec.ts`, `templates/chatExport.tex`): the template
    loads `inputenc` and `listings` with no `literate` table, so an arrow,
    a check mark or CJK text in a message, or an accented letter in a
    tool's output inside `lstlisting`, should fail or drop. Not compiled
    here (no TeX). Naming xelatex or lualatex in the template is the
    owner's choice.

### Checked and declined on 2026-12-12

- **`validateWorkflowIdentity` refuses a branch name holding `@`**
  (`supabase/functions/github-app-token-exchange/auth.ts`). Splitting at
  the first `@` would read the workflow file `texra.yml@x.yml` as
  `texra.yml`; the check refuses what it cannot tell apart, on purpose.
- **`HttpBody.urlParams` for `postOAuthForm`**: two lines, no fault.
  Taken up on 2026-12-13 beside the same file's two `Duration.millis`
  timeouts: `HttpClientRequest.bodyUrlParams` and `acceptJson` also
  replace the hand-set `Content-Type` and `Accept` headers, so the
  request's shape is the platform's rather than restated; a sign-in
  change, left for the owner to merge.
- **A root-level file named `pdf` read as that type** (`droppedFiles.ts`):
  too rare to carry a rule.
- **A lone carriage return as a line break in a command's delivery**
  (`bashDelivery.ts`): a choice.

## The 2026-12-13 run

The sixteenth read. Since 2026-12-12 the tree changed by refactoring and one
feature (a new OpenAI model and its reasoning option), with no dependency
bump that exports something hand-written code restates. Three read-only
sweeps (the harness and llm; the app, the extension, the desktop app and the
trace viewer; the CLI, the scripts and the workflows) read function bodies
again. No package replaces anything, the sixteenth run to find none; three
findings are a package handed the wrong thing (**cli-table3** an `undefined`
width list, **postal-mime** text where it wants bytes, effect/cli's
completion descriptors read for half of what they say). npm's download
counts could again not be read (`api.npmjs.org`); `registry.npmjs.org`
answers.

Landed:

- **Item 22, the grep tool's count.** A line of ripgrep's output was called
  a match. The summary and the paging hint name a file (both listing
  modes), a matching line, or a line when context or a multi-line match is
  printed; `offset` and `head_limit` say they count output lines. Counting
  matches under `-C` still means `--json`, and nothing asks for it.
- **A markdown table wider than the pane threw** (`renderAnsiTable`,
  `packages/cli/src/chat/tui/render/ansiMarkdown.ts`). `tableColWidths`
  returned `undefined` to let **cli-table3**
  ([npm](https://www.npmjs.com/package/cli-table3), 0.6.5, published
  2024-05-12) size to content, but an explicit `colWidths: undefined`
  replaces the package's default `[]` and its layout reads index 0 of it:
  8 columns at width 30, 14 at 80. The reply was replaced by the error
  marker. It returns `[]`. A table inside a blockquote also had the quote
  bar on its first line only; it goes through `withQuoteGutter` as a fence
  does.
- **`texra plugin` printed a plugin's own text with its control sequences**
  (`packages/cli/src/commands/plugin.ts`). The trust review of `install`,
  `enable` and `update` wrote a hook's command as written, so a carriage
  return and an erase-line in it showed another command; it goes through
  `visibleControlText`, as `texra run`'s prompt for the same request does.
  The listing strips them from a version, a source and declared names.
- **`texra run` printed a script's labels as written**
  (`scriptPlainOutput.ts`): a section, a call's label and a background
  script's title, control sequences and line breaks included. Each is one
  clean line, as the TUI and the status line already print them.
- **Completion left out flags the parser takes and listed the global ones
  twice** (`completionCommandTree.ts`). In effect/cli's descriptor an
  absent `negation` is `no-<name>` and `false` is none; only a string was
  read, so `--no-color`, `--no-pr`, `--no-gitignore` and `--no-browser` were
  in no script. `Completions.fromCommand` already lists the global flags
  among each command's own, and they were appended again (the fish script
  falls from 959 lines to 798). `--help` and `-h` come from passing the
  built-ins, one list (`CLI_BUILT_IN_FLAGS`) the parser's config reads too;
  the built-ins get no negated form, since `--no-help` shows the help.
- **bash completed nothing for `--flag=value`** (`completionBash.ts`):
  readline splits the word at `=`, so the flag was never the previous word
  and the command scan stopped at the value. Run with the split bash makes:
  `--output-format=js`, `--model=x run --in`, `--cwd=/tmp models sh`.
- **`read_file` garbled an email's 8-bit body** (`ReadTool.ts`,
  `emlParser.ts`). The file was decoded as UTF-8 before **postal-mime**
  ([npm](https://www.npmjs.com/package/postal-mime), 4.2.1, published
  2026-11-10) saw it, so a part in ISO-8859-1, GB2312 or Shift_JIS arrived
  with its bytes already replaced. The parser takes the bytes and decodes
  each part by its charset.
- **`web_fetch` returned a binary response as text** (`WebFetchTool.ts`): a
  PDF or an image decoded to mojibake under "Fetched". A body holding a NUL
  character is refused, the error naming its media type; no table of types.
- **A session label lost the quote closing its last term**
  (`cleanSessionDescription`): quotes and sentence punctuation were one
  trailing class. Only a pair around the whole label goes.
- **A hook's launcher or inline code in another spelling was reviewed as a
  pinned program** (`pinHook`): `Npx`, `NPX.CMD` and `Node.exe -e` (Windows
  and macOS run them), and a code flag among bundled short flags
  (`bash -lc`, `python3 -uc`).
- **The file list hid a name for a substring** (`passesFileFilters`,
  `packages/texra/src/common/files/fileListingRules.ts`): `_diff` hid
  `reaction_diffusion.tex`, `versions` hid `unit_conversions.tex`, `draw`
  hid `drawbacks.md`, in the launcher's lists and in the label search. A
  keyword matches as a word of the name.
- **A cleaned latexdiff lost the commands ahead of `\documentclass`**
  (`processLineByLine`, `packages/texra/src/latex/latexdiff.ts`):
  latexdiff's own `%DIF ADD <file>` header line is a skip marker, so
  `\pdfoutput=1`, `\PassOptionsToPackage` and `\RequirePackage` before the
  class were dropped. Not run against latexdiff here (not installed).
- **A tool card painted Markdown as a diff** (`isDiffContent`): two lines
  beginning `---` (frontmatter, two rules) made every bullet a removed
  line. A diff is told by `--- `, `+++ ` and `@@ ` as a unified diff writes
  them.
- **The LaTeX chat export kept control characters** (`latexSpec.ts`): one
  ESC from a coloured command stops TeX. Not compiled here (no TeX). Item
  23 is unchanged.

### Open after 2026-12-13

Items 2, 5, 12, 15 (both), 19, 21 and 23 are unchanged. Item 22 is closed.

24. **zsh completes nothing for a command after a global flag**
    (`completionZsh.ts`): the command scan stops at the first word that is
    not a command name, so `texra --cwd /x models show <TAB>` falls to the
    root's arguments. bash skips flags and their values in the same scan.
    The repeatable flags (`--source`, `--input`, `--context`) also carry no
    `*`, so zsh offers each once. No zsh in the session; yesterday's zsh
    change was read and not run either, so this wants a run before more is
    written on it.
25. **A stable release cut from `release/0.40` would open a PR that sets
    `main` to that version** (`.github/workflows/version-bump.yml`: it
    checks out and targets `main` for any tag without a `-`).
    `node scripts/bump-workspace-version.mjs --from v0.40.3 --check`
    reports `expected 0.40.4, found 1.0.0-preview.8`. A person merges the
    PR, so the harm is a wrong PR; the target branch is the owner's call.
26. **`read_file` sends a text `.key` file as a Keynote document**
    (`OFFICE_EXTENSIONS`): a PEM or GPG key. A Keynote file is a zip, so
    its first bytes would tell them apart.
27. **One CRLF line makes an edit rewrite every line ending**
    (`readEditorText` / `writeEditorText`): a file of mixed endings is
    written back all CRLF. Counting which ending is the majority is the
    editors' rule; whether to keep each line's own is a choice.
28. **A custom endpoint on `http:` is called over `https:`** (`hostPath`,
    `packages/harness/src/model/modelSettings.ts`), pinned by
    `CodingPlanSubscriptionsRuntime.vitest.ts`. A local OpenAI-compatible
    server speaks plain HTTP. Same family as item 15 (Overleaf).
29. **The line break before `.**Heading`** is a `replaceAll` over the whole
    source (`createMarkdownProcessor.ts`), so it also edits a fenced block
    holding `a.**B` and the text the copy button copies. A core rule over
    text tokens would confine it. Rare input.
30. **Needs a Mac or the desktop editor**: Cmd+Option+E may report `Dead`
    (a dead key on the US layout), which `latinKey` passes through and the
    shortcut registry drops; the Monaco BibTeX and LaTeX grammars read `%`
    inside a URL as a comment; a `\criticize` call spanning lines is
    underlined on its first line only (`inlineCriticism.ts`).

### Checked and declined on 2026-12-13

- **`--no-<name>` for every switch.** The parser takes it only where the
  descriptor leaves the negation open; a flag declared with none is not
  offered one, and the built-ins are held back by name.
- **A media-type table for `web_fetch`.** An allow-list of text types
  misses the next one (`application/x-ndjson`, `application/toml`); the
  body's own NUL characters decide.
- **`drawings`, `conversions` and `mytemplate` as excluded names.** They
  were hidden by accident of spelling; nothing says they should be.
- **`firstSentence` cutting a tool description at `e.g. `**: a heuristic
  over third-party text, too small to carry a rule.
- **An arXiv DOI and a pasted `git clone https://git@git.overleaf.com/…`**
  are refused where they could be read: feature gaps, not faults.

## The 2026-12-14 run

The seventeenth read. Since 2026-12-13 the tree changed by refactoring,
performance work and a preview release, with no dependency bump that exports
something hand-written code restates. The lines those commits added were read
for date, retry, cache, parse and escape code, and none of it is a package's
job. No package replaces anything, for the seventeenth run in a row. The
run took three open items instead:

- **Item 28, a custom endpoint on `http:`** (`modelSettings.ts`). The URL
  keeps the protocol written; a bare `host/path` still goes to `https:`.
  `CodingPlanSubscriptionsRuntime.vitest.ts` pinned the old rewrite and now
  expects `http:`.
- **Item 26, a text `.key` file read as Keynote** (`ReadTool.ts`). A file
  under an office extension is attached only when its first bytes open an
  office container (zip, OLE compound file, or `{\rtf`). Anything else is
  read as text. This covers a PEM or GPG key, and any other text file
  saved under an office extension. Not **file-type**
  ([npm](https://www.npmjs.com/package/file-type)): three signatures cover
  every extension in `OFFICE_EXTENSIONS`, and the package would still need
  this list to map its answers back to them.
- **Item 27, one CRLF line rewriting every ending** (`readEditorText`). The
  file's ending is the one most of its lines use, as editors decide it. A
  tie reads as LF. Keeping each line's own ending is still possible but
  not done.

### Open after 2026-12-14

Items 2, 5, 12, 15 (both), 19, 21, 23, 24, 25, 29 and 30 are unchanged.
Items 26, 27 and 28 are closed.

## The 2026-12-15 run

The eighteenth read. Since 2026-12-14 the tree gained the Antigravity tool
over the Agent Client Protocol, the Codex CLI's limits read, several accounts
per subscription and the makers' marks; the dependency bumps (`lru-cache`
11.6, `ws` 8.23.2, `glob` 15.0.3, the two agent SDKs) export nothing that
hand-written code restates. This run did read `registry.npmjs.org`;
`api.npmjs.org` (download counts) is still outside the network policy. Two
things were taken:

- **Item 29, the line break before `.**Heading`** (`createMarkdownRenderer.ts`).
  The `replaceAll` over the whole source is gone. A markdown-it core rule
  after `inline` puts a soft break between a text token ending in a period
  and a `**` bold run starting with a capital, so a fenced block, a code
  span, math and a `**` that opens nothing stay as written, and a table
  row holding `one.**Two**` is no longer cut in two. The paragraph, list and
  heading cases render as before, on both hosts.
- **The Codex limits read spawned a bare `codex`** (`askCodex`,
  `planQuotas.ts`). Every other command is looked up with the installed
  **which** ([npm](https://www.npmjs.com/package/which)) on the search path
  extended with the app's directories (`whichOnExtendedPath`,
  `CommandDirs`), since a desktop app started from the dock may lack the
  folders a CLI is installed to. The read does the same now, and asks
  nothing when there is no executable. Not run against a Codex CLI: none is
  installed here.

### Open after 2026-12-15

Items 2, 5, 12, 15 (both), 19, 21, 24, 25 and 30 are unchanged. Item 29
is closed. Item 23 is closed: the LaTeX chat export, its template and its
compile step were deleted; the transcript exports Markdown and HTML.

31. **`askCodex` writes its own JSON-RPC lines** (`CODEX_REQUESTS`, the
    `id: 2` literal its answer is matched on, about 40 lines), while
    `connectJsonRpcProcess` with `framing: 'lines'` landed the same day for
    Antigravity. Moving the read onto the connection deletes the request
    text and the line filter, and gives a signed-out Codex's error a
    message. It sends `"jsonrpc": "2.0"`, which Codex's app server leaves
    out of its own lines; whether it accepts the field needs a run against
    a Codex CLI.
32. **The npm shim on Windows.** The app's `codex` tool finds the native
    binary inside a global `@openai/codex` install (`findCliBinary`,
    `vendorPackages.ts`); the limits read in the harness finds only an
    executable on the search path, so an npm-installed Codex on Windows
    shows no limits before the first reply. The lookup is the app's, the
    read the harness's; a port for one binary is more than the read is
    worth unless a second harness caller appears.

### Checked and declined on 2026-12-15

- **`@agentclientprotocol/sdk` for `antigravity.ts`**
  ([npm](https://www.npmjs.com/package/@agentclientprotocol/sdk), 2.15.0,
  published 2026-12-11). Its `ClientSideConnection` and `ndJsonStream` would
  replace the five wire schemas (about 85 lines); the connection is already
  the harness's. It has Zod as a peer dependency, which this tree removed,
  and a Promise-based connection whose handlers would each need a runtime.
  The tool also uses two methods that are the CLI's own (`session/set_model`,
  the `accept-edits` mode), which the package's types do not name.
- **An icon package for `MAKER_MARKS`** (`@lobehub/icons-static-svg`,
  `simple-icons`). Twelve path strings, one per mark, are in the bundle
  under the source's licence; a package would add a dependency to the UI
  kit to read the same twelve. Neither package's contents were compared
  mark by mark.
- **`Schedule` for `resendDelayMs`** (`resend.ts`). The pause is the
  provider's `retryAfterMs` when it names one, which a schedule over
  failure counts does not read; `jitteredExponentialBackoffMs` already has
  one owner.
