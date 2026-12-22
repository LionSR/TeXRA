# `@texra-ai/worldline/transcript`

<!-- Generated from `packages/harness/src/transcriptEntry.ts` by `npm run docgen`; do not edit. -->

Browser-safe transcript row projections and cross-process view
synchronization for UI renderers (CLI TUI, VS Code webviews, desktop
renderer, and static trace viewer).

> **Guide:** Read [Live views](/api/views-and-transcripts)
> for how `SessionView`, `openSessionView`, and `TranscriptRow` fit
> together, with end-to-end rendering examples.

### Key exports by role

- **Cross-process view synchronization**: [`openSessionView`](#opensessionview)
  keeps a renderer's `SessionView` in
  sync across an IPC or message transport using ordered event batches
  ([`CommitOrdinalSchema`](#commitordinalschema)), the other inputs a
  transport serves ([`SessionViewInputSchema`](#sessionviewinputschema)), and
  transcript subscriptions
  ([`TranscriptSubscription`](#transcriptsubscription)).
- **Transcript row union**: [`TranscriptRow`](#transcriptrow) (with shared
  fields on [`TranscriptRowBase`](#transcriptrowbase)) discriminates on
  `kind` across [`UserRow`](#userrow),
  [`StreamingTextRow`](#streamingtextrow), [`ToolRow`](#toolrow),
  [`CompactionActivityRow`](#compactionactivityrow),
  [`ContextManagementRow`](#contextmanagementrow),
  [`WebSearchRow`](#websearchrow), [`ErrorRow`](#errorrow), and
  [`LogRow`](#logrow).
- **Structured tool cards**: [`ToolRowModel`](#toolrowmodel) and
  [`ToolSection`](#toolsection) (`ToolStatusSection`, `ToolBadgesSection`,
  `ToolDiffSection`, `ToolCodeSection`, `ToolTextSection`, `ToolFileSection`,
  `ToolFileListSection`, `ToolFileGroupsSection`) structure tool inputs and
  outputs without custom per-tool UI parsing.
- **Text budgets & headlines**: [`rowHeadline`](#rowheadline),
  [`transcriptText`](#transcripttext), [`elideText`](#elidetext),
  [`paintsNothing`](#paintsnothing), and
  [`TextBudget`](#textbudget) format and truncate row text for terminal and
  compact UIs.

## buildMcpToolName

Build the `mcp:<server>/<tool>` wire name for an MCP tool call. Single
source of the `mcp:` contract so a plugin reporting an external agent's
MCP call and the recognition/display side here can't drift: if the producer used its own literal, a drift would silently make
`isMcpToolName` return false for every MCP call and names would render
verbatim.

```ts
function buildMcpToolName(server: string, tool: string): string
```

## changedRunIds

IDs whose run or pending requests may have changed between two listings.
An iterable guarantees unchanged membership and parentage. On the first
read, a missed update or a change to the tree, rebuild from the view.

```ts
function changedRunIds(
  previous: SessionListing | undefined,
  view: SessionListing,
): Iterable<RunId> | undefined
```

## childRunOf

What child run a call by this tool name starts, or undefined for a call
that starts none. Only the harness's own names count: a namespaced
lookalike (`claude:subagent`, an MCP tool) is another tool.

```ts
const childRunOf: (toolName: string) => "agent" | "program" | undefined
```

## CommitOrdinal

A position in the session's commit order ({@link CommitOrdinalSchema}).

```ts
type CommitOrdinal = typeof CommitOrdinalSchema.Type;
```

## CommitOrdinalSchema

The session-wide insert ordinal a replay follows; zero is "before the
first commit", the cursor an empty view starts from. Local: no row
stores one.

```ts
const CommitOrdinalSchema: Int
```

## CompactionActivityRow

One compaction of the run's context, from its start to its outcome.

```ts
interface CompactionActivityRow extends TranscriptRowBase {
  readonly kind: 'compactionActivity';
  readonly status: CompactionActivityStatus;
  /** No later row replaces this one. */
  readonly final: boolean;
  readonly label: string;
}
```

## CompactionActivityStatus

Where a compaction stands: running, its outcome, or interrupted when
its run stopped before one.

```ts
type CompactionActivityStatus =
  | 'running'
  | CompactionActivityOutcome
  | 'interrupted';
```

## compareByNewestCreationTime

The order every listing of one session's runs uses: newest first by commit
order (`createdAt`, never the wall clock), ties broken by id.

```ts
function compareByNewestCreationTime(
  a: { readonly id: string; readonly createdAt: number },
  b: { readonly id: string; readonly createdAt: number },
): number
```

## ContextManagementRow

A note on the context window: its label and its numbers.

```ts
interface ContextManagementRow extends TranscriptRowBase {
  readonly kind: 'contextManagement';
  readonly label: string;
  readonly items: readonly StatItem[];
}
```

## ElidedText

What an elision keeps: the head and tail lines, and how many it hid.

```ts
interface ElidedText {
  readonly head: readonly string[];
  readonly tail: readonly string[];
  /** Lines between `head` and `tail`; zero when nothing was hidden. */
  readonly hiddenLines: number;
}
```

## elideText

Split a text into the lines a host will paint under its own budget. The
elision only ever removes whole lines from the middle, so the first and
last lines of an output stay visible at any budget.

```ts
function elideText(
  text: TranscriptText,
  budget: TextBudget,
): ElidedText
```

## ErrorDetailKey

One of {@link ERROR_DETAIL_KEYS}.

```ts
type ErrorDetailKey = (typeof ERROR_DETAIL_KEYS)[number];
```

## ErrorRow

A failure the run recorded, with its detail lines.

```ts
interface ErrorRow extends TranscriptRowBase {
  readonly kind: 'error';
  /** The failure headline. */
  readonly summary: TranscriptText;
  /** Canonical detail field set, in display order: a host shows each as a
   *  `key: value` line. */
  readonly details: readonly ErrorRowDetail[];
  /** The model call's failure the row records, as its verdict: an app
   *  with words of its own for it shows them where the row shows the
   *  verdict's plain words (the summary, or the `message` detail). */
  readonly failure?: ModelFailure;
}
```

## ErrorRowDetail

One `key: value` line of an error's detail block, pre-stringified so both
hosts show the same rendering of the same field.

```ts
interface ErrorRowDetail {
  readonly key: ErrorDetailKey;
  readonly value: string;
}
```

## isScriptCall

Whether a row is a script's call: a tool card under a stage. Only the
loop's script dispatch puts a card under a stage, so the stages that hold
one are a run's script stages.

```ts
function isScriptCall(row: ReadonlyDeep<TranscriptRow>): row is Extract<
  TranscriptRow,
  { kind: 'tool' }
> & {
  readonly stageId: string;
}
```

## LiveSessionView

One session's live view. Readers share the union of their transcript sets.

```ts
interface LiveSessionView {
  /** The latest snapshot published here. */
  readonly current: () => SessionView;
  /** The first complete snapshot, then changes to the listing or the
   *  selected transcripts. A slow reader receives the latest complete
   *  change. A cursor advance alone wakes only its waiters. */
  readonly changes: Stream.Stream<SessionView>;
  /** The initial task list, then the latest summaries, control and approvals
   *  when these change. Text alone and unrelated writes leave it undisturbed. */
  readonly listings: Stream.Stream<SessionListing>;
  /** A complete listing on entry, then when one of the named summaries,
   *  local holders or their requests changes. Includes creation and removal. */
  readonly listingsFor: (
    ids: readonly RunId[],
  ) => Stream.Stream<SessionListing>;
  /** The initial listing and its commit, then changes to holders, requests,
   *  held runs and their trees' spending. A holder can precede its start. */
  readonly activity: Stream.Stream<Pick<SessionView, 'listing' | 'cursor'>>;
  /** All currently answerable requests, including the initial empty list. */
  readonly requests: Stream.Stream<SessionListing['requests']>;
  /** The first listing without announcements, then changes to answerable
   *  requests and to runs finishing a turn. A cancelled turn is silent. */
  readonly attention: Stream.Stream<Attention>;
  /** Runs at a wait or end on entry, then those that reach or change at
   *  such a boundary. A run can appear again when its last approval closes. */
  readonly turnEnds: Stream.Stream<RunView>;
  /** Subscribe for the caller's scope. The handle replaces just this caller's set. */
  readonly subscribe: SubscribeTranscripts;
}
```

## LogRow

A plain log line: a `default` row, or a row with no message type.

```ts
interface LogRow extends TranscriptRowBase {
  readonly kind: 'log';
  readonly text: TranscriptText;
}
```

## MessageSender

A message from another run or the receiving run's own note.

```ts
type MessageSender = typeof MessageSenderSchema.Type;
```

## normalizeToolName

Canonical lookup key for a tool name: namespaces stripped, lowercased.
Every name-keyed display rule (`toolDisplayKind`,
`deriveToolInputPreview`, icon and label maps) keys off this, so a
namespaced name from a delegated sub-agent gets the same treatment as the
registry name it wraps.

```ts
function normalizeToolName(toolName: string): string
```

## openSessionView

Open a live view over a transport for the caller's scope. Changing the
selected transcripts restarts the watch from the last complete batch.
Each call owns an independent view, even on the same connection.
`applied` waits for a position that this reader will receive, for example
the listing position of a completed task. An unrelated store commit can
be absent from this watch. A wait bound to a history counts only its commits.

```ts
const openSessionView: (watch: WatchSession) => Effect<{ activity: Stream<Pick<SessionView, "cursor" | "listing">, never, never>; applied: (commit: number, historyId?: string | undefined) => Effect<SessionView, never, never>; attention: Stream<Attention, never, never>; changes: Stream<SessionView, never, never>; current: () => SessionView; listings: Stream<SessionListing, never, never>; listingsFor: (ids: readonly (RunId)[]) => Stream<SessionListing, never, never>; requests: Stream<readonly { readonly answeredBy: AnsweredBy; readonly payload: { readonly data: BashRequest; readonly kind: "bash"; } | { readonly data: UserQuestionRequest; readonly kind: "userQuestion"; } | { readonly data: { readonly contextFiles: readonly string[]; readonly inputFiles: readonly string[]; readonly instruction: string; readonly label: string; readonly mediaFiles: readonly string[]; readonly model: string; readonly options?: null | undefined | { readonly [x: string]: boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (boolean | null | number | readonly (any | boolean | null | number | string | { readonly [x: string]: any | any | boolean | null | number | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string; })[] | string | { readonly [x: string]: any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | boolean | null | number | readonly (any | any | boolean | null | number | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string)[] | string; }; }; readonly script?: null | undefined | { readonly calls: readonly { readonly preview: string; readonly toolName: string; }[]; readonly source: string; readonly title: null | string; }; readonly system: string; readonly task: boolean; readonly tools: readonly string[]; readonly workingDirectory?: string | undefined; }; readonly kind: "proposal"; } | { readonly data: PluginTrustRequest; readonly kind: "pluginTrust"; } | { readonly data: ToolEditRequest; readonly kind: "toolEdit"; } | { readonly data: MessageRequest; readonly kind: "message"; }; readonly requestId: string; readonly runId: RunId; }[], never, never>; subscribe: SubscribeTranscripts; turnEnds: Stream<RunView, never, never>; }, never, Scope>
```

## paintsNothing

Whether a text paints nothing: it holds only whitespace and zero-width
characters. The one test the row projector drops a text row by, and a
painter applies after its own passes (a terminal's control-sequence
strip).

```ts
function paintsNothing(text: string): boolean
```

## PayloadLanguage

Serialization format {@link stringifyPayload} chose for a value.

```ts
type PayloadLanguage = 'yaml' | 'plaintext';
```

## requestsForRun

One run's pending requests in their original order. Unchanged groups
keep their identity when another run receives a new request.

```ts
function requestsForRun(
  requests: SessionListing['requests'],
  id: RunId,
): SessionListing['requests']
```

## rowHeadline

The headline a row leads with: its own text, untrimmed and unsanitized;
a host sanitizes for its surface at paint.

```ts
function rowHeadline(row: ReadonlyDeep<TranscriptRow>): string
```

## ScriptCallStatus

Where one of a script's calls stands, as its row shows it.

```ts
type ScriptCallStatus =
  | 'queued'
  | 'running'
  | 'interrupted'
  | 'completed'
  | 'reused'
  | 'skipped'
  | 'cancelled'
  | 'failed'
  | 'not run';
```

## ScriptCallView

One call a script issued, as a stage lists it.

```ts
interface ScriptCallView {
  /** The card's id (`logId`). */
  readonly id: string;
  readonly toolName: string;
  /** The name of the agent a `subagent` call started, before that the call's
   *  own label; any other call's tool and preview. */
  readonly label: string;
  readonly status: ScriptCallStatus;
  readonly section: string | null;
  /** The row's facts in order, as `drafter · retried · a.md · 1m 12s ·
   *  $0.31` reads. */
  readonly facts: readonly string[];
  /** What the row says first: its error, a note, or a run's request. */
  readonly detail?:
    | { readonly kind: 'error'; readonly text: string }
    | { readonly kind: 'notRun' | 'interrupted' }
    | {
        readonly kind: 'request';
        readonly payload: ReadonlyDeep<RequestPayload>;
      };
  /** The child run a `subagent` call launched: the row opens it, and a host
   *  shows the call as a summary of that run. A call with none (any other
   *  tool's, or a `subagent` call that launched nothing: rejected before its
   *  launch, reused, still queued) has only its own card to show. */
  readonly child?: {
    readonly id: RunId;
    readonly createdAt: RunView['createdAt'];
    readonly kind: RunView['identity']['kind'];
  };
  /** The run under the call waiting on the user: Review opens it. */
  readonly askingRunId?: RunId;
  /** An agent row whose agent takes a message here now (`acceptsFollowUp`,
   *  the rule the composer it opens reads): opening it is talking to it
   *  (a host's talk-to-agent action). Any other agent opens read-only. */
  readonly talkable: boolean;
  /** A running call whose child run takes Stop (its `actions`): a host's
   *  stop action on the row, which answers the call `Skipped`. */
  readonly stoppable: boolean;
  /** A finished agent's answer, else what its child last said, cut to its
   *  first line: never the delivery envelope or later paragraphs. */
  readonly summary?: string;
}
```

## ScriptSectionView

The calls a script issued under one `section()` title.

```ts
interface ScriptSectionView {
  /** The guest's `section()` title; null before its first. */
  readonly title: string | null;
  /** The section's calls, in issue order. */
  readonly calls: readonly ScriptCallView[];
}
```

## scriptStages

The script stages of a run's transcript, oldest first: one per `script`
call that issued a call, its calls in issue order (first appearance) and
grouped by section. A windowed view can supply just the stages and rows
on screen, with the run's full child list for retries and costs.

```ts
function scriptStages(
  run: Pick<RunView, 'childIds'> & {
    readonly transcript: Pick<TranscriptView, 'stages' | 'rows'>;
  },
  view: Pick<SessionListing, 'runs' | 'requests'>,
): ScriptStageView[]
```

## ScriptStageView

A script's stage: its calls, by section, and what they add up to.

```ts
interface ScriptStageView {
  /** The stage's id; its calls' cards carry it as their `stageId`. */
  readonly id: string;
  /** The outcome its stage closed with; null while it is open. */
  readonly outcome: RunOutcome | null;
  /** Every call, in issue order. */
  readonly calls: readonly ScriptCallView[];
  readonly sections: readonly ScriptSectionView[];
  /** How many of `calls` run a child, and how many wait on this window. */
  readonly agents: number;
  readonly needsYou: number;
  /** What every child its calls launched has cost so far, their own
   *  agents included (`treeUsage`), discarded attempts included. */
  readonly costUsd: number;
}
```

## SentMessage

A message one run sent another, as its `send` call names them.

```ts
interface SentMessage {
  /** The run it is addressed to. */
  readonly to: RunId;
  readonly text: string;
}
```

## SessionSubscription

The request a session, a service or a renderer makes for view inputs.

```ts
type SessionSubscription = typeof SessionSubscriptionSchema.Type;
```

## SessionSubscriptionSchema

Where a view resumes reading. Each transcript has its own sequence
position, independent of the session's commit cursor. Resume with
the revision from the local snapshot of the last complete batch.

```ts
const SessionSubscriptionSchema: Struct<{ readonly aggregates: $Array<Struct<{ readonly fromSeq: Int; readonly id: brand<String, "RunId">; }>>; readonly cursor: Int; readonly revision: optional<NonEmptyString>; }>
```

## SessionViewInput

One input of the session view ({@link SessionViewInputSchema}).

```ts
type SessionViewInput = typeof SessionViewInputSchema.Type;
```

## SessionViewInputSchema

One input of the session view, as the reader orders them: what a frame
carries across a wire.

```ts
const SessionViewInputSchema: Union<readonly [TaggedStruct<"event", { readonly event: Union<readonly [Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly grants: Struct<{ readonly limit: optional<Literal<"ask">>; readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off"]>>>; }>; readonly identity: Union<readonly [Struct<{ readonly agent: NonEmptyString; readonly kind: Literal<"agent">; readonly tool: optional<NonEmptyString>; }>, Struct<{ readonly kind: Literal<"process">; readonly tool: NonEmptyString; }>, Struct<{ readonly kind: Literal<"script">; readonly title: NonEmptyString; }>]>; readonly maxCostUsd: NullOr<Finite>; readonly parent: NullOr<Struct<{ readonly call: NullOr<Struct<{ readonly awaited: Boolean; readonly callId: NonEmptyString; readonly card: NonEmptyString; }>>; readonly id: brand<String, "RunId">; readonly uid: String; }>>; readonly provenance: NullOr<Struct<{ readonly at: Int; readonly from: Struct<{ readonly id: brand<String, "RunId">; readonly uid: String; }>; }>>; readonly seq: Int; readonly stageId: optional<String>; readonly takesFollowUps: Boolean; readonly type: Literal<"run.start">; readonly uid: String; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly runIds: $Array<brand<String, "RunId">>; readonly seq: Int; readonly type: Literal<"run.removed">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly binding: optional<Struct<{ readonly backend: NonEmptyString; }>>; readonly commit: Int; readonly config: Union<readonly [Struct<{ readonly instruction: String; readonly model: optional<String>; readonly name: NonEmptyString; readonly workingDirectory: optional<String>; }>, Struct<{ readonly assignment: String; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly messageSource: optional<Struct<{ readonly deliveryId: optional<NonEmptyString>; readonly service: NonEmptyString; }>>; readonly model: String; readonly program: NullOr<NonEmptyString>; readonly workingDirectory: optional<String>; }>]>; readonly seq: Int; readonly type: Literal<"run.config">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly error: optional<Union<readonly [Struct<{ readonly kind: Literals<readonly ["disk-full", "result-lost", "unexpected"]>; readonly message: String; }>, Struct<{ readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly provider: optional<String>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<(PlanRoute)[]>>; readonly resetsInMs: optional<Int>; }>>; readonly requestId: optional<String>; readonly source: Literal<"model">; readonly status: optional<Int>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly provider: optional<String>; readonly session: optional<Struct<{ readonly needsReauth: Boolean; readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; }>>; readonly source: Literal<"route">; }>]>; readonly kind: Literal<"model">; }>]>>; readonly exit: optional<Struct<{ readonly code: NullOr<Int>; readonly timedOut: Boolean; }>>; readonly outcome: Enum<{ readonly CANCELLED: "cancelled"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; readonly preview: optional<String>; readonly seq: Int; readonly type: Literal<"run.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly kind: NonEmptyString; readonly plugin: NonEmptyString; readonly seq: Int; readonly type: Literal<"plugin.fact">; readonly unavailable: optional<String>; readonly value: Codec<Json, Json, never, never>; readonly version: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly type: Literal<"run.activate">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly reason: Literals<readonly ["user", "released", "cap"]>; seq: Int; readonly type: Literal<"run.stop">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly by: Literals<readonly ["model", "user"]>; commit: Int; readonly description: String; seq: Int; readonly type: Literal<"run.description">; readonly usage: optional<Struct<{ readonly cacheWriteTokens: optional<Int>; readonly cachedInputTokens: optional<Int>; readonly cost: Finite; readonly inputTokens: Int; readonly outputTokens: Int; readonly reasoningTokens: optional<Int>; readonly usagePlan: optional<String>; readonly usageRoute: optional<Union<readonly [Literals<readonly [...(PlanRoute)[], "api-key"]>, Literal<"claude-subscription">]>>; }>>; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly content: Union<readonly [Struct<{ readonly displayText: optional<String>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; readonly source: optional<Struct<{ readonly context: optional<NonEmptyString>; readonly deliveryId: optional<NonEmptyString>; readonly place: NonEmptyString; readonly service: NonEmptyString; readonly url: optional<String>; readonly workspace: NonEmptyString; }>>; }>, Struct<{ readonly elsewhere: optional<Struct<{ readonly label: String; readonly project: String; }>>; readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; readonly uid: optional<String>; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; readonly media: optional<$Array<Struct<{ readonly digest: String; readonly mimeType: NonEmptyString; readonly name: NonEmptyString; readonly reference: optional<NonEmptyString>; }>>>; readonly skills: optional<$Array<String>>; readonly text: String; }>, Struct<{ readonly delivery: Struct<{ readonly attributes: optional<$Array<Struct<{ readonly name: String; readonly value: String; }>>>; readonly exit: optional<Struct<{ readonly code: NullOr<Int>; readonly timedOut: Boolean; }>>; readonly family: String; readonly lines: optional<$Array<String>>; readonly message: optional<String>; readonly output: optional<Struct<{ readonly files: $Array<String>; readonly response: String; }>>; readonly response: optional<String>; readonly runId: String; readonly summary: optional<Struct<{ readonly costUsd: Finite; readonly durationMs: Int; readonly errorCause: NullOr<String>; readonly files: $Array<String>; readonly name: String; readonly outcome: Literals<readonly ["completed", "failed", "stopped"]>; readonly sectionCount: Int; readonly tally: Struct<{ readonly cancelled: Int; readonly completed: Int; readonly failed: Int; readonly skipped: Int; }>; }>>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; }>>; readonly wallTimeMs: optional<Finite>; }>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; readonly source: optional<Struct<{ readonly context: optional<NonEmptyString>; readonly deliveryId: optional<NonEmptyString>; readonly place: NonEmptyString; readonly service: NonEmptyString; readonly url: optional<String>; readonly workspace: NonEmptyString; }>>; }>, Struct<{ readonly elsewhere: optional<Struct<{ readonly label: String; readonly project: String; }>>; readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; readonly uid: optional<String>; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; }>]>; readonly followUpId: NonEmptyString; readonly holdUntil: optional<Literal<"turn">>; seq: Int; readonly type: Literal<"followup.queued">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly disposition: Literals<readonly ["turn", "answered", "dropped"]>; readonly followUpId: NonEmptyString; seq: Int; readonly type: Literal<"followup.consumed">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly type: Literal<"followup.paused">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly messages: $Array<NonEmptyString>; seq: Int; readonly type: Literal<"followup.suggested">; readonly usage: optional<Struct<{ readonly cacheWriteTokens: optional<Int>; readonly cachedInputTokens: optional<Int>; readonly cost: Finite; readonly inputTokens: Int; readonly outputTokens: Int; readonly reasoningTokens: optional<Int>; readonly usagePlan: optional<String>; readonly usageRoute: optional<Union<readonly [Literals<readonly [...(PlanRoute)[], "api-key"]>, Literal<"claude-subscription">]>>; }>>; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly snapshot: Struct<{ readonly limit: optional<Literal<"ask">>; readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off"]>>>; }>; readonly type: Literal<"approval.policy">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly payload: Struct<{ readonly at: Literals<readonly ["turn.ready", "turn.begin", "waiting"]>; readonly turn: Int; }>; seq: Int; readonly type: Literal<"run.position">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly data: optional<Codec<Json, Json, never, never>>; readonly level: Enum<{ ERROR: "error"; INFO: "info"; WARN: "warn"; }>; readonly message: String; readonly messageType: optional<Enum<{ readonly CONTEXT_COMPACTION_ACTIVITY: "contextCompactionActivity"; readonly CONTEXT_MANAGEMENT: "contextManagement"; readonly DEFAULT: "default"; readonly ERROR: "error"; readonly MODEL_RESPONSE: "modelResponse"; readonly THINKING: "thinking"; readonly USER_MESSAGE: "userMessage"; readonly WEB_SEARCH: "webSearch"; }>>; seq: Int; readonly type: Literal<"log">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly elided: optional<Int>; seq: Int; readonly stream: Literals<readonly ["stdout", "stderr"]>; readonly text: String; readonly type: Literal<"process.output">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly card: optional<Struct<{ readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly badges: $Array<String>; readonly kind: Literal<"badges">; readonly label: String; }>, Struct<{ readonly files: $Array<Struct<{ readonly note: optional<String>; readonly path: String; }>>; readonly kind: Literal<"fileList">; readonly label: String; }>]>>; readonly title: String; }>>; commit: Int; readonly input: Codec<Json, Json, never, never>; readonly logId: String; readonly section: optional<String>; seq: Int; readonly stageId: optional<String>; readonly toolName: String; readonly type: Literal<"tool.start">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly log: optional<Struct<{ readonly card: optional<Struct<{ readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly badges: $Array<String>; readonly kind: Literal<"badges">; readonly label: String; }>, Struct<{ readonly files: $Array<Struct<{ readonly note: optional<String>; readonly path: String; }>>; readonly kind: Literal<"fileList">; readonly label: String; }>]>>; readonly title: String; }>>; readonly error: optional<String>; readonly exitCode: optional<Int>; readonly input: optional<Codec<Json, Json, never, never>>; readonly output: optional<Codec<Json, Json, never, never>>; readonly summary: optional<String>; readonly toolName: String; }>>; readonly logId: String; readonly result: optional<Union<readonly [Struct<{ readonly contextEdit: optional<Struct<{ readonly from: Int; readonly to: Int; readonly with: NonEmptyString; }>>; readonly edits: optional<$Array<Struct<{ readonly hunks: optional<$Array<Struct<{ readonly lines: $Array<String>; readonly newLines: Int; readonly newStart: Int; readonly oldLines: Int; readonly oldStart: Int; }>>>; readonly lineChanges: optional<Struct<{ readonly added: Int; readonly removed: Int; }>>; readonly path: String; readonly startLine: optional<Int>; }>>>; readonly endTurn: optional<Boolean>; readonly files: optional<$Array<Struct<{ readonly description: optional<String>; readonly mimeType: String; readonly path: String; }>>>; readonly output: optional<String>; readonly reuseKey: optional<NonEmptyString>; readonly reusedFrom: optional<NonEmptyString>; readonly status: Literal<"executed">; readonly submitsOutput: optional<Literal<true>>; readonly summary: optional<String>; readonly userInstruction: optional<String>; readonly value: optional<Codec<Json, Json, never, never>>; }>, Struct<{ readonly error: NonEmptyString; readonly name: optional<NonEmptyString>; readonly status: Literal<"error">; readonly summary: optional<String>; readonly userInstruction: optional<String>; }>]>>; seq: Int; readonly skipped: optional<Literal<true>>; readonly stageId: optional<String>; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; readonly type: Literal<"tool.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly type: Literal<"usage">; readonly usage: Struct<{ readonly cacheWriteTokens: optional<Int>; readonly cachedInputTokens: optional<Int>; readonly cost: Finite; readonly inputTokens: Int; readonly outputTokens: Int; readonly reasoningTokens: optional<Int>; readonly usagePlan: optional<String>; readonly usageRoute: optional<Union<readonly [Literals<readonly [...(PlanRoute)[], "api-key"]>, Literal<"claude-subscription">]>>; }>; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly contextWindow: Int; readonly inputTokens: Int; seq: Int; readonly type: Literal<"context.state">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly cut: optional<Literals<readonly ["length", "content-filter"]>>; readonly reasoning: optional<String>; readonly responseId: String; readonly seq: Int; readonly text: optional<String>; readonly type: Literal<"response">; }>]>; readonly read: Literals<readonly ["listing", "aggregate", "all"]>; }>, TaggedStruct<"chunk", { readonly ended: optional<Literal<true>>; readonly from: Int; readonly kind: optional<Literals<readonly ["thinking", "modelResponse"]>>; readonly rowId: String; readonly runId: brand<String, "RunId">; readonly text: String; readonly to: Int; }>, TaggedStruct<"local", { readonly controlledElsewhere: optionalKey<$Array<brand<String, "RunId">>>; readonly historyId: optional<NonEmptyString>; readonly requests: $Array<Struct<{ readonly answeredBy: Union<readonly [Literal<"person">, Literals<readonly ["bash", "toolEdit", "superYolo"]>]>; readonly payload: Union<readonly [Struct<{ readonly data: Struct<{ readonly lineChanges: Struct<{ readonly added: Int; readonly removed: Int; }>; readonly path: String; readonly relativePath: String; readonly sourceTool: String; }>; readonly kind: Literal<"toolEdit">; }>, Struct<{ readonly data: Struct<{ readonly command: String; readonly cwd: optional<String>; }>; readonly kind: Literal<"bash">; }>, Struct<{ readonly data: Struct<{ readonly message: String; readonly project: String; readonly to: String; }>; readonly kind: Literal<"message">; }>, Struct<{ readonly data: Struct<{ readonly digest: String; readonly native: Boolean; readonly path: String; readonly plugin: String; readonly review: $Array<String>; readonly version: optional<String>; }>; readonly kind: Literal<"pluginTrust">; }>, Struct<{ readonly data: Struct<{ readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly instruction: String; readonly label: String; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly model: String; readonly options: optional<NullOr<$Record<String, Codec<Json, Json, never, never>>>>; readonly script: optional<NullOr<Struct<{ readonly calls: $Array<Struct<{ readonly preview: String; readonly toolName: String; }>>; readonly source: String; readonly title: NullOr<String>; }>>>; readonly system: withDecodingDefault<String, never>; readonly task: Boolean; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly workingDirectory: optional<String>; }>; readonly kind: Literal<"proposal">; }>, Struct<{ readonly data: Struct<{ readonly context: optional<String>; readonly questions: $Array<Struct<{ readonly allowFreeText: Boolean; readonly header: optional<String>; readonly multiSelect: Boolean; readonly options: $Array<Struct<{ readonly description: optional<String>; readonly label: NonEmptyString; }>>; readonly question: NonEmptyString; }>>; }>; readonly kind: Literal<"userQuestion">; }>]>; readonly requestId: NonEmptyString; readonly runId: brand<String, "RunId">; }>>; readonly revision: optional<NonEmptyString>; readonly runsHere: $Array<brand<String, "RunId">>; }>, TaggedStruct<"subscriptions", { readonly set: $Array<Struct<{ readonly fromSeq: Int; readonly id: brand<String, "RunId">; }>>; }>, TaggedStruct<"replay.complete", {}>, TaggedStruct<"drained", { readonly cursor: Int; }>]>
```

## sessionViews

Pair each complete read with the view it produced. Each consumer starts with a fresh
updater, so a replay cannot share state with an earlier subscription.

```ts
const sessionViews: <E, R>(reads: Stream<readonly (SessionViewInput)[], E, R>) => Stream<{ readonly inputs: readonly (SessionViewInput)[]; readonly view: SessionView; }, E, R>
```

## stageChildIds

The children launched under a script stage, in the view's order.
An undefined stage selects direct dispatches outside a script.

```ts
function stageChildIds(
  run: RunView,
  view: Pick<SessionListing, 'runs'>,
  stageId: string | undefined,
): readonly RunId[]
```

## StatItem

One labeled number from a context-management row.

```ts
interface StatItem {
  /** Stable key hosts use to pick an icon; never shown as-is. */
  readonly key: 'maxTokens' | 'utilization' | 'contextWindow';
  readonly label: string;
  readonly value: string;
}
```

## StreamingTextRow

Model text and thinking share one shape: streaming markdown.

```ts
interface StreamingTextRow extends TranscriptRowBase {
  readonly kind: 'assistant' | 'thinking';
  readonly text: TranscriptText;
  /** True while the producer is still appending to `text`. */
  readonly streaming: boolean;
  /** The limit that ended an assistant's answer early, from its
   *  response; each reader words it. */
  readonly cut?: ResponseCut;
}
```

## SubscribeTranscripts

Select runs for the caller's scope. All readers of the same run share
one complete transcript and one position in its history.

```ts
type SubscribeTranscripts = (
  ids: readonly RunId[],
) => Effect.Effect<TranscriptInterest, never, Scope.Scope>;
```

## TextBudget

Head/tail line budget a host chooses for one paint.

```ts
interface TextBudget {
  readonly headLines: number;
  readonly tailLines: number;
}
```

## TimelineEntry

One entry of the layout: a row no stage holds, or a stage and its rows.

```ts
type TimelineEntry<
  Row extends Pick<TranscriptRow, 'id' | 'seqNo' | 'stageId'>,
  S extends Stage = Stage,
> =
  | { readonly kind: 'row'; readonly row: Row }
  | { readonly kind: 'stage'; readonly stage: S; readonly rows: Row[] };
```

## ToolBadgesSection

A section of short badges.

```ts
interface ToolBadgesSection extends ToolSectionBase {
  readonly kind: 'badges';
  readonly badges: readonly string[];
}
```

## ToolCodeSection

A section of code or a serialized payload, with its language.

```ts
interface ToolCodeSection extends ToolSectionBase {
  readonly kind: 'code';
  readonly text: TranscriptText;
  /** Highlighting hint: a language id, or the serializer that produced it. */
  readonly language: string | PayloadLanguage;
}
```

## ToolDiffSection

A section showing one hunk's old and new text.

```ts
interface ToolDiffSection extends ToolSectionBase {
  readonly kind: 'diff';
  readonly oldText: string;
  readonly newText: string;
  /** Painter label for this hunk when no real file section can represent it. */
  readonly fileLabel?: string;
}
```

## ToolDisplayKind

The display treatment a tool's name selects.

```ts
type ToolDisplayKind =
  | 'edit'
  | 'read'
  | 'write'
  | 'search'
  | 'bash'
  | 'script';
```

## ToolFileGroupsSection

A section of files in labeled groups (a proposal's input, context and
media files).

```ts
interface ToolFileGroupsSection extends ToolSectionBase {
  readonly kind: 'fileGroups';
  readonly groups: readonly ProposalFileGroup[];
}
```

## ToolFileListSection

A section listing files, each with its note and line changes.

```ts
interface ToolFileListSection extends ToolSectionBase {
  readonly kind: 'fileList';
  readonly files: readonly ToolSectionFile[];
}
```

## ToolFileNamespace

Which path vocabulary a {@link ToolFileSection} names.

```ts
type ToolFileNamespace = 'workspace' | 'run';
```

## ToolFileSection

A section naming one file, optionally a line range of it.

```ts
interface ToolFileSection extends ToolSectionBase {
  readonly kind: 'file';
  readonly path: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly namespace: ToolFileNamespace;
  /** What the call changed in this file, when its result records it
   *  (`EditRecordSchema.hunks`): what a host opens as the edit's diff. */
  readonly hunks?: readonly DiffHunk[];
}
```

## ToolIdentifierSection

A section naming one identifier (an agent, a model, a command).

```ts
interface ToolIdentifierSection extends ToolSectionBase {
  readonly kind: 'identifier';
  readonly value: string;
  /** Parenthetical qualifier, e.g. the model an agent runs on. */
  readonly note?: string;
}
```

## ToolRow

One tool call's card.

```ts
interface ToolRow extends TranscriptRowBase {
  readonly kind: 'tool';
  /** What a host paints for the call, live output included. */
  readonly model: ToolRowModel;
  /** The card the row was built from, without live output: what a
   *  conversation export formats. */
  readonly log: ToolCallLog;
  /** A script's call's section, as its card's `tool.start` names it. */
  readonly section?: string;
  /** The run waited or ended while the call was open: the call never
   *  finished, so nothing records how it ended, and the row reads failed
   *  with {@link CUT_BY_RUN_END_NOTE} as its model's error. A result that
   *  lands once the run runs again replaces it. */
  readonly cutByRunEnd?: true;
}
```

## ToolRowModel

What a host paints for one tool call: its header, its sections, its
output and its status.

```ts
interface ToolRowModel {
  /** Tool name as a user reads it (`MCP fs/read`, `Multi-agent workflow`). */
  readonly headerLabel: string;
  /** Untruncated single-line "what is this call doing" text; `''` when the
   *  call says nothing beyond its name. Hosts cut it to their own width. */
  readonly headerPreview: string;
  /** The display treatment the tool's name selects; absent for a tool with
   *  the generic one. A `bash` call's output is terminal text. */
  readonly kind?: ToolDisplayKind;
  /** The row draws the call's change as an old/new diff: an `edit`-kind
   *  call, or an edit tool a delegated agent or a provider names its own
   *  way, whose input the diff could be read from. */
  readonly isEdit: boolean;
  readonly sections: readonly ToolSection[];
  readonly output: ToolRowOutput;
  /** The message the call sent another run (`executions` `send`). */
  readonly sent?: SentMessage;
  /** Untruncated error text, or the note of a call the run's end cut
   *  short (`ToolRow.cutByRunEnd`). Named `preview` because hosts cut it. */
  readonly errorPreview?: TranscriptText;
  /** The instruction a user typed when rejecting or redirecting the call:
   *  present exactly when the card reads as the user's feedback. */
  readonly userInstruction?: TranscriptText;
  /** A completed shell or MCP call that printed nothing: "it ran and printed
   *  nothing" is a result for a call whose output is the point. */
  readonly showsNoOutputMarker: boolean;
  readonly status: ToolRowStatus;
  /** The limit a running call is stopped at, the one its tool enforces;
   *  absent once it finished or was interrupted, and on a call with no
   *  limit. */
  readonly timeoutMs?: number;
  /** The exit status a failed call reported. A successful call's says
   *  nothing its status does not, so it carries none. */
  readonly exitCode?: number;
}
```

## ToolRowOutput

A call's output as the generic output block carries it: shown; absent;
withheld, because the row says it only in another form (the header cut to
its width, a file link, an edit's diff, a sent message), keeping its untruncated text for a
full transcript to print; or repeated, because the row already paints that
text in full elsewhere (its error, the sections that hold it, the bare
`written` its file link implies).

```ts
type ToolRowOutput =
  | { readonly kind: 'shown'; readonly text: TranscriptText }
  | { readonly kind: 'empty' }
  | { readonly kind: 'withheld'; readonly text: TranscriptText }
  | { readonly kind: 'repeated' };
```

## ToolRowStatus

How a tool row's call stands: its call's own status, or `interrupted` for
a call still open on a run nobody drives (its process died). Nothing works
on such a call until the run resumes and issues it again, so no host
shows it as running.

```ts
type ToolRowStatus = ToolCallStatus | 'interrupted';
```

## ToolSection

One section of a tool row's body, by its `kind`.

```ts
type ToolSection =
  | ToolTextSection
  | ToolCodeSection
  | ToolIdentifierSection
  | ToolFileSection
  | ToolFileGroupsSection
  | ToolFileListSection
  | ToolDiffSection
  | ToolBadgesSection
  | ToolStatusSection;
```

## ToolSectionBase

What every tool-row section carries.

```ts
interface ToolSectionBase {
  /** Display prefix (`Files:`, `Instruction:`); empty for an unlabeled body. */
  readonly label: string;
}
```

## ToolSectionFile

One file row inside a {@link ToolFileListSection}.

```ts
interface ToolSectionFile {
  readonly path: string;
  /** Parenthetical qualifier for this file alone — a patch's change kind
   *  (`add`/`update`/`delete`), for instance. */
  readonly note?: string;
  readonly lineChanges?: LineChanges;
}
```

## ToolStatusSection

A section stating a status: running, finished or failed. A plugin
reporting another agent's work states it in this one vocabulary.

```ts
interface ToolStatusSection extends ToolSectionBase {
  readonly kind: 'status';
  readonly status: ToolCallStatus;
}
```

## ToolTextSection

A section of plain text.

```ts
interface ToolTextSection extends ToolSectionBase {
  readonly kind: 'text';
  readonly text: TranscriptText;
}
```

## TranscriptInterest

One subscriber's transcript set, held for the scope that subscribed it.

```ts
interface TranscriptInterest {
  /** Replace the set. */
  readonly set: (next: readonly RunId[]) => Effect.Effect<void>;
}
```

## transcriptPrefix

Number of leading rows known to be unchanged, or undefined if
stages differ. A reader can resume there even if it missed frames.
A new source or an edit farther back can give zero.

```ts
function transcriptPrefix(
  before: TranscriptView,
  after: TranscriptView,
): number | undefined
```

## TranscriptRow

One row of a run's transcript, by its `kind`.

```ts
type TranscriptRow =
  | StreamingTextRow
  | UserRow
  | ErrorRow
  | ToolRow
  | WebSearchRow
  | ContextManagementRow
  | CompactionActivityRow
  | LogRow;
```

## TranscriptRowBase

Fields every row carries, stamped by the transcript projection from the event
that wrote it. Optional keys are spread-omitted rather than set to
`undefined`, so a row built from the same facts twice is structurally
identical.

```ts
interface TranscriptRowBase {
  /** The writing event's id (a card's, a stream's, a stage's) or its durable
   *  coordinates; stable across deltas. */
  readonly id: string;
  /** First-appearance order of the row within its run's transcript: the
   *  projection's slot counter. A host-local row carries the position it was
   *  written after (0: before every row), which places it in the merge. */
  readonly seqNo: number;
  readonly timestamp: number;
  readonly level: LogLevel;
  /** The stage the row belongs to (`Stage.id`), from its event's
   *  `stageId`. */
  readonly stageId?: string;
  /** Present when a host synthesized this row rather than the projection
   *  building it from an event: a local notice the run itself never recorded. Such a
   *  row is immutable from birth, carries the host's own id, and takes its
   *  place in the order where the host merges it into the run's rows. */
  readonly origin?: 'local';
}
```

## TranscriptRowKind

The `kind` of a {@link TranscriptRow}.

```ts
type TranscriptRowKind = TranscriptRow['kind'];
```

## TranscriptSubscription

A run whose transcript the view holds, and the seq its history is read
from (`TranscriptSubscriptionSchema`).

```ts
type TranscriptSubscription =
  (typeof TranscriptSubscriptionSchema)['Type'];
```

## transcriptTail

The base fixes row positions, stages, call summaries and the printable
prefix. Pass a row from base.rows to current for its latest text in this
snapshot. Reading view.rows applies all replacements once instead.

```ts
function transcriptTail(view: TranscriptView): {
  readonly base: TranscriptView;
  readonly current: (row: TranscriptRow) => TranscriptRow;
}
```

## transcriptText

`raw` as a row's text; an empty string is the one shared empty text.

```ts
function transcriptText(raw: string): TranscriptText
```

## TranscriptText

One text-bearing field of a transcript row.

```ts
interface TranscriptText {
  /** The complete text, as the producer wrote it; a model or log text
   *  without the zero-width characters and blank lines it led with. */
  readonly full: string;
}
```

## transcriptTimeline

The transcript's stages, each with its rows, among its other rows.

```ts
function transcriptTimeline<
  Row extends Pick<TranscriptRow, 'id' | 'seqNo' | 'stageId'>,
  S extends Stage,
>(transcript: {
  readonly rows: readonly Row[];
  readonly stages: readonly S[];
}): TimelineEntry<Row, S>[]
```

## UserRow

A message the run took from a person or an agent.

```ts
interface UserRow extends TranscriptRowBase {
  readonly kind: 'user';
  /** Who sent it; absent on the person's own message. Every host draws a
   *  message with a sender as received from it, never as the person's. */
  readonly sender?: MessageSender;
  /** The sender's external service, null for a local user. A log without
   * sender information establishes no origin. */
  readonly source?: AgentConfig['messageSource'] | null;
  /** The message as its follow-up shows it (`followUpDisplay`): a delivery
   *  is its summary, not its envelope. */
  readonly text: TranscriptText;
  /** Present on a background script's delivery, whose text is its summary. */
  readonly scriptDelivery?: true;
  /** Media that was sent to the model beside the text, by kind (no bytes);
   *  empty when none was. */
  readonly attachments: readonly MediaAttachmentKind[];
  /** What a follow-up attached, by address, which "Fork from here" carries;
   *  empty when it attached nothing. */
  readonly media: readonly StoredMedia[];
  /** The finished point "Fork from here" cuts at: the `seq` of the wait the
   *  run stood at before it took this message. Absent on the first message,
   *  which no wait precedes. */
  readonly forkAt?: number;
}
```

## viewDiagnosticsLayer

The logger of a view's runtime, which builds no process diagnostics layer:
each entry takes the log sink's write path, redacted unless a host marked the
sink trusted, instead of Effect's default console logger. An entry keeps its
level: fork-failure reports and view update defects show in DevTools as the
errors they are.

```ts
const viewDiagnosticsLayer: Layer.Layer<never>
```

## WatchSession

An initial replay followed by complete batches in commit order.

```ts
type WatchSession = (
  subscription: SessionSubscription,
) => Stream.Stream<readonly SessionViewInput[]>;
```

## WebSearchRow

A web search the model ran; its headline is the query ({@link rowHeadline}).

```ts
interface WebSearchRow extends TranscriptRowBase {
  readonly kind: 'webSearch';
  readonly query?: string;
}
```

## withForkFailureReporting

A runtime whose `runFork` reports a fiber's failure or defect on exit.
`Fiber.addObserver` fires on every exit, including fibers a
caller later `Fiber.join`s, so a joined failure is logged here and still
delivered to the joiner. `runPromise` and `runSync` hand their exits to
the caller already.

```ts
function withForkFailureReporting<R, ER>(
  runtime: ManagedRuntime.ManagedRuntime<R, ER>,
): ManagedRuntime.ManagedRuntime<R, ER>
```
