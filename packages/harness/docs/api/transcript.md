# `@texra-ai/worldline/transcript`

<!-- Generated from `packages/harness/src/transcriptEntry.ts` by `npm run docgen`; do not edit. -->

Browser-safe transcript row projections and cross-process view
synchronization for UI renderers (CLI TUI, VS Code webviews, desktop
renderer, and static trace viewer).

> **Guide:** Read [Views, Transcripts & Renderers](/api/views-and-transcripts)
> for how `SessionView`, `RemoteSessionView`, and `TranscriptRow` fit
> together, with end-to-end rendering examples.

### Key exports by role

- **Cross-process view synchronization**: [`RemoteSessionView`](#remotesessionview)
  and [`SessionInputs`](#sessioninputs) keep a renderer's `SessionView` in
  sync across an IPC or message transport using ordered event batches
  ([`CommitOrdinalSchema`](#commitordinalschema)), the other inputs a
  transport serves ([`SessionViewInputSchema`](#sessionviewinputschema)), and
  transcript subscriptions
  ([`TranscriptSubscriptionSchema`](#transcriptsubscriptionschema)).
- **Transcript row union**: [`TranscriptRow`](#transcriptrow) (with shared
  fields on [`TranscriptRowBase`](#transcriptrowbase)) discriminates on
  `kind` across [`UserRow`](#userrow),
  [`StreamingTextRow`](#streamingtextrow), [`ToolRow`](#toolrow),
  [`CompactionActivityRow`](#compactionactivityrow),
  [`ContextManagementRow`](#contextmanagementrow),
  [`WebSearchRow`](#websearchrow), [`ErrorRow`](#errorrow),
  [`LogRow`](#logrow), and
  [`ProgressStatusRow`](#progressstatusrow).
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

## childRunOf

What child run a call by this tool name starts, or undefined for a call
that starts none. Only the harness's own names count: a namespaced
lookalike (`claude:agent`, an MCP tool) is another tool.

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

## CompactionActivityBlock

One stable transcript block projected from a correlated activity
lifecycle; its status says what else it carries.

```ts
type CompactionActivityBlock = {
  readonly operationId: string;
  readonly startPosition: number;
  readonly startedAt: number;
} & (
  | { readonly status: 'running' }
  | {
      readonly status: 'interrupted';
      /** The result boundary that finalized an unmatched start; absent
       *  while a later row only moved past it, when its outcome may still
       *  replace the interruption. */
      readonly finalThroughSeqNo?: number;
    }
  | {
      readonly status: 'completed';
      /** What the compaction freed. */
      readonly freed: Extract<
        CompactionActivityData,
        { state: 'completed' }
      >['freed'];
      /** How many messages an edit the agent asked for replaced; absent
       *  for a summary. */
      readonly replaced?: number;
    }
  | { readonly status: 'failed' | 'cancelled' | 'skipped' }
);
```

## CompactionActivityRow

One compaction of the run's context, from its start to its outcome.

```ts
interface CompactionActivityRow extends TranscriptRowBase {
  readonly kind: 'compactionActivity';
  readonly block: CompactionActivityBlock;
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

## dispatchedChildren

The runs `run` launched that are not a script's calls: what its dispatch
card lists (a direct `agent` call that detached, a background script's
run). A child whose card (`launch.card`) sits under a script stage, awaited
or sent to the background, has its one home in that stage's rows.

```ts
function dispatchedChildren<Run extends RunView>(
  run: Run,
  view: { readonly runs: ReadonlyMap<RunId, Run> },
): Run[]
```

## DisplayRowSchema

A displayable row as read from the store: a display case with its
envelope columns.

```ts
const DisplayRowSchema: Union<readonly [Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly grants: Struct<{ readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; }>; readonly identity: Union<readonly [Struct<{ readonly agent: NonEmptyString; readonly kind: Literal<"agent">; readonly tool: optional<NonEmptyString>; }>, Struct<{ readonly kind: Literal<"process">; readonly tool: NonEmptyString; }>, Struct<{ readonly kind: Literal<"script">; readonly title: NonEmptyString; }>]>; readonly maxCostUsd: NullOr<Finite>; readonly parent: NullOr<Struct<{ readonly call: NullOr<Struct<{ readonly awaited: Boolean; readonly callId: NonEmptyString; readonly card: NonEmptyString; }>>; readonly id: brand<String, "RunId">; readonly uid: String; }>>; readonly provenance: NullOr<Struct<{ readonly at: Int; readonly from: Struct<{ readonly id: brand<String, "RunId">; readonly uid: String; }>; }>>; readonly seq: Int; readonly takesFollowUps: Boolean; readonly type: Literal<"run.start">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly runIds: $Array<brand<String, "RunId">>; readonly seq: Int; readonly type: Literal<"run.removed">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly kind: NonEmptyString; readonly plugin: NonEmptyString; readonly seq: Int; readonly type: Literal<"plugin.fact">; readonly unavailable: optional<String>; readonly value: Codec<Json, Json, never, never>; readonly version: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly type: Literal<"run.activate">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly binding: optional<Struct<{ readonly backend: NonEmptyString; readonly declinedRoutes: $Array<Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>>; }>>; commit: Int; readonly config: Union<readonly [Struct<{ readonly instruction: String; readonly model: optional<String>; readonly name: NonEmptyString; readonly workingDirectory: optional<String>; }>, Struct<{ readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly displayInstruction: optional<String>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly instruction: withDecodingDefault<String, never>; readonly label: String; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly model: String; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly code: NonEmptyString; readonly kind: Literal<"background">; readonly timeoutMs: optional<Int>; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; }>, Struct<{ readonly args: $Record<String, Codec<Json, Json, never, never>>; readonly kind: Literal<"program">; readonly name: NonEmptyString; }>]>>; readonly skills: optional<$Array<String>>; readonly system: withDecodingDefault<String, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly workingDirectory: optional<String>; }>]>; seq: Int; readonly type: Literal<"run.config">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly reason: Literals<readonly ["user", "released", "cap"]>; seq: Int; readonly type: Literal<"run.stop">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly error: optional<Union<readonly [Struct<{ readonly kind: Literals<readonly ["disk-full", "result-lost", "unexpected"]>; readonly message: String; }>, Struct<{ readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly partialText: optional<String>; readonly provider: optional<String>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly requestId: optional<String>; readonly source: Literal<"model">; readonly status: optional<Int>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly provider: optional<String>; readonly session: optional<Struct<{ readonly needsReauth: Boolean; readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; }>>; readonly source: Literal<"route">; }>]>; readonly kind: Literal<"model">; }>]>>; readonly outcome: Enum<{ readonly CANCELLED: "cancelled"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; readonly output: Struct<{ readonly files: $Array<String>; readonly response: String; readonly structured: optional<Codec<Json, Json, never, never>>; }>; seq: Int; readonly type: Literal<"run.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly by: Literals<readonly ["model", "user"]>; commit: Int; readonly description: String; seq: Int; readonly type: Literal<"run.description">; readonly usage: optional<Struct<{ readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly cachedInputTokens: optional<Int>; readonly cost: Finite; readonly inputTokens: Int; readonly outputTokens: Int; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usagePlan: optional<String>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[], "api-key"]>>; }>>; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly content: Union<readonly [Struct<{ readonly displayText: optional<String>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; readonly media: optional<$Array<Struct<{ readonly digest: String; readonly mimeType: NonEmptyString; readonly name: NonEmptyString; }>>>; readonly skills: optional<$Array<String>>; readonly text: String; }>, Struct<{ readonly delivery: Struct<{ readonly attributes: optional<$Array<Struct<{ readonly name: String; readonly value: String; }>>>; readonly exit: optional<Struct<{ readonly code: NullOr<Int>; readonly timedOut: Boolean; }>>; readonly family: String; readonly lines: optional<$Array<String>>; readonly message: optional<String>; readonly output: optional<Struct<{ readonly files: $Array<String>; readonly response: String; }>>; readonly response: optional<String>; readonly runId: String; readonly summary: optional<Struct<{ readonly costUsd: Finite; readonly durationMs: Int; readonly errorCause: NullOr<String>; readonly files: $Array<String>; readonly name: String; readonly outcome: Literals<readonly ["completed", "failed", "stopped"]>; readonly sectionCount: Int; readonly tally: Struct<{ readonly cancelled: Int; readonly failed: Int; readonly ok: Int; readonly skipped: Int; }>; }>>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; }>>; readonly wallTimeMs: optional<Finite>; }>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; }>, Struct<{ readonly control: Union<readonly [Struct<{ readonly kind: Literal<"compact">; }>, Struct<{ readonly kind: Literal<"model">; readonly model: NonEmptyString; }>]>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; }>]>; readonly followUpId: NonEmptyString; readonly holdUntil: optional<Literal<"turn">>; seq: Int; readonly type: Literal<"followup.queued">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly disposition: Literals<readonly ["turn", "answered", "applied", "dropped"]>; readonly followUpId: NonEmptyString; seq: Int; readonly type: Literal<"followup.consumed">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly answeredBy: Union<readonly [Literal<"person">, Literals<readonly ["bash", "toolEdit", "superYolo"]>]>; at: Int; commit: Int; readonly payload: Union<readonly [Struct<{ readonly data: Struct<{ readonly addedLines: Int; readonly content: String; readonly path: String; readonly relativePath: String; readonly removedLines: Int; readonly sourceTool: String; }>; readonly kind: Literal<"toolEdit">; }>, Struct<{ readonly data: Struct<{ readonly command: String; readonly cwd: optional<String>; }>; readonly kind: Literal<"bash">; }>, Struct<{ readonly data: Struct<{ readonly digest: String; readonly native: Boolean; readonly path: String; readonly plugin: String; readonly review: $Array<String>; readonly version: optional<String>; }>; readonly kind: Literal<"pluginTrust">; }>, Struct<{ readonly data: Struct<{ readonly credentialSwitch: NullOr<Union<readonly [Struct<{ readonly kind: Literal<"decline-route">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; readonly route: Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>; }>, Struct<{ readonly kind: Literal<"new-key">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>]>>; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly partialText: optional<String>; readonly provider: optional<String>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly requestId: optional<String>; readonly source: Literal<"model">; readonly status: optional<Int>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly provider: optional<String>; readonly session: optional<Struct<{ readonly needsReauth: Boolean; readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; }>>; readonly source: Literal<"route">; }>]>; readonly model: String; }>; readonly kind: Literal<"retry">; }>, Struct<{ readonly data: Struct<{ readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly instruction: String; readonly label: String; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly model: String; readonly options: optional<NullOr<$Record<String, Codec<Json, Json, never, never>>>>; readonly script: optional<NullOr<Struct<{ readonly calls: $Array<Struct<{ readonly preview: String; readonly toolName: String; }>>; readonly source: String; readonly title: NullOr<String>; }>>>; readonly system: withDecodingDefault<String, never>; readonly task: Boolean; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly workingDirectory: optional<String>; }>; readonly kind: Literal<"proposal">; }>, Struct<{ readonly data: Struct<{ readonly plan: Struct<{ readonly objective: NonEmptyString; }>; }>; readonly kind: Literal<"planApproval">; }>, Struct<{ readonly data: Struct<{ readonly context: optional<String>; readonly questions: $Array<Struct<{ readonly allowFreeText: Boolean; readonly header: optional<String>; readonly multiSelect: Boolean; readonly options: $Array<Struct<{ readonly description: optional<String>; readonly label: NonEmptyString; }>>; readonly question: NonEmptyString; }>>; }>; readonly kind: Literal<"userQuestion">; }>]>; readonly requestId: NonEmptyString; seq: Int; readonly type: Literal<"request.opened">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly decision: Union<readonly [Struct<{ readonly action: Literal<"approve">; readonly edit: optional<Union<readonly [Struct<{ readonly contextFiles: optional<$Array<String>>; readonly inputFiles: optional<$Array<String>>; readonly instruction: optional<String>; readonly kind: Literal<"proposal">; readonly mediaFiles: optional<$Array<String>>; readonly model: optional<String>; }>, Struct<{ readonly content: String; readonly kind: Literal<"toolEdit">; }>]>>; }>, Struct<{ readonly action: Literal<"approve_and_goal">; readonly autoApproveAll: optional<Literal<true>>; }>, Struct<{ readonly action: Literal<"submit">; readonly answers: $Record<String, Union<readonly [String, $Array<String>]>>; }>, Struct<{ readonly action: Literal<"skip">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"retry">; readonly credentials: optional<Literal<"personal">>; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"reject">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"deny">; readonly reason: String; }>, Struct<{ readonly action: Literal<"cancel">; readonly cause: optional<String>; }>]>; readonly requestId: NonEmptyString; seq: Int; readonly type: Literal<"request.decided">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly snapshot: Struct<{ readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; }>; readonly type: Literal<"approval.policy">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly payload: Struct<{ readonly at: Literals<readonly ["turn.ready", "turn.begin", "turn.end", "waiting"]>; readonly turn: Int; }>; seq: Int; readonly type: Literal<"run.position">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly data: optional<Codec<Json, Json, never, never>>; readonly level: Enum<{ readonly DEBUG: "debug"; readonly ERROR: "error"; readonly INFO: "info"; readonly WARN: "warn"; }>; readonly message: String; readonly messageType: optional<Enum<{ CONTEXT_COMPACTION_ACTIVITY: "contextCompactionActivity"; CONTEXT_MANAGEMENT: "contextManagement"; DEFAULT: "default"; ERROR: "error"; MODEL_RESPONSE: "modelResponse"; PROGRESS_STATUS: "progressStatus"; THINKING: "thinking"; USER_MESSAGE: "userMessage"; WEB_SEARCH: "webSearch"; }>>; seq: Int; readonly type: Literal<"log">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly elided: optional<Int>; seq: Int; readonly stream: Literals<readonly ["stdout", "stderr"]>; readonly text: String; readonly type: Literal<"process.output">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly attempt: optional<Int>; readonly card: optional<Struct<{ readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly badges: $Array<String>; readonly kind: Literal<"badges">; readonly label: String; }>, Struct<{ readonly files: $Array<Struct<{ readonly note: optional<String>; readonly path: String; }>>; readonly kind: Literal<"fileList">; readonly label: String; }>]>>; readonly title: String; }>>; commit: Int; readonly input: Codec<Json, Json, never, never>; readonly logId: String; readonly section: optional<String>; seq: Int; readonly stageId: optional<String>; readonly toolName: String; readonly type: Literal<"tool.start">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly log: optional<Struct<{ readonly card: optional<Struct<{ readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly badges: $Array<String>; readonly kind: Literal<"badges">; readonly label: String; }>, Struct<{ readonly files: $Array<Struct<{ readonly note: optional<String>; readonly path: String; }>>; readonly kind: Literal<"fileList">; readonly label: String; }>]>>; readonly title: String; }>>; readonly error: optional<String>; readonly exitCode: optional<Int>; readonly input: optional<Codec<Json, Json, never, never>>; readonly output: optional<Codec<Json, Json, never, never>>; readonly summary: optional<String>; readonly toolName: String; }>>; readonly logId: String; readonly result: optional<Union<readonly [Struct<{ readonly contextEdit: optional<Struct<{ readonly from: Int; readonly to: Int; readonly with: NonEmptyString; }>>; readonly edits: optional<$Array<Struct<{ readonly lineChanges: optional<Struct<{ readonly added: Int; readonly removed: Int; }>>; readonly path: String; readonly startLine: optional<Int>; }>>>; readonly endTurn: optional<Boolean>; readonly files: optional<$Array<Struct<{ readonly description: optional<String>; readonly mimeType: String; readonly path: String; }>>>; readonly output: optional<String>; readonly reuseKey: optional<NonEmptyString>; readonly reusedFrom: optional<NonEmptyString>; readonly status: Literal<"executed">; readonly submitsOutput: optional<Literal<true>>; readonly summary: optional<String>; readonly userInstruction: optional<String>; readonly value: optional<Codec<Json, Json, never, never>>; }>, Struct<{ readonly error: NonEmptyString; readonly name: optional<NonEmptyString>; readonly status: Literal<"error">; readonly summary: optional<String>; readonly userInstruction: optional<String>; }>]>>; seq: Int; readonly skipped: optional<Literal<true>>; readonly stageId: optional<String>; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; readonly type: Literal<"tool.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly type: Literal<"usage">; readonly usage: Struct<{ readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly cachedInputTokens: optional<Int>; readonly cost: Finite; readonly inputTokens: Int; readonly outputTokens: Int; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usagePlan: optional<String>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[], "api-key"]>>; }>; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly contextWindow: Int; readonly inputTokens: Int; seq: Int; readonly type: Literal<"context.state">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly id: String; readonly kind: Literals<readonly ["thinking", "modelResponse"]>; seq: Int; readonly type: Literal<"stream.start">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly finalText: optional<String>; readonly id: String; seq: Int; readonly type: Literal<"stream.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly cut: optional<Literals<readonly ["length", "content-filter"]>>; seq: Int; readonly text: String; readonly type: Literal<"response.finalized">; }>]>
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

## LogRow

A plain log line: a `default` row, or a row with no message type.

```ts
interface LogRow extends TranscriptRowBase {
  readonly kind: 'log';
  readonly text: TranscriptText;
}
```

## makeSessionViewUpdater

An updater over an empty, quiet view; a `debug` input changes its
transcript verbosity.

```ts
function makeSessionViewUpdater(): SessionViewUpdater
```

## MessageSender

Who sent a message a run took, when not the person: another run (with
its label as the session names it, when it has one, and whether the
session still holds it, so a host links only to a run it can show), a
host's notice by its source, or the run's own note for a later time.

```ts
type MessageSender =
  | {
      readonly kind: 'run';
      readonly runId: RunId;
      readonly label?: string;
      readonly inSession: boolean;
    }
  | { readonly kind: 'notification'; readonly source: string }
  | { readonly kind: 'self' };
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

## ProgressStatusRow

A status note: its message, and no untyped payload beside it.

```ts
interface ProgressStatusRow extends TranscriptRowBase {
  readonly kind: 'progressStatus';
  readonly summary: TranscriptText;
}
```

## RemoteSessionView

A session's view built where its store is not: a webview, a renderer, a
client of another process. The caller serves `SessionInputs` from its
transport, in the order the store's reader produced them; the layer runs
the same updater over them a session runs over its store, and `subscribe`
names the aggregates each of the caller's ports wants transcripts for (an
empty set removes the port).

```ts
class RemoteSessionView extends Context.Service<
  RemoteSessionView,
  {
    /** The current view. */
    readonly current: () => SessionView;
    /** The current view, then every later one; as
     *  `SessionViewService.changes`, it ends, or dies, with the updates. */
    readonly changes: Stream.Stream<SessionView>;
    /** Subscribe `set`'s transcripts for the caller's scope; the handle
     *  replaces the set. */
    readonly subscribe: SubscribeTranscripts;
  }
>()('@texra-ai/worldline/session/RemoteSessionView')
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
  | 'finished'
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
  /** An `agent` call's label or agent; any other call's tool and preview. */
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
  /** The child run an `agent` call launched: the row opens it, and a host
   *  shows the call as a summary of that run. A call with none (any other
   *  tool's, or an `agent` call that launched nothing: rejected before its
   *  launch, reused, still queued) has only its own card to show. */
  readonly childRunId?: RunId;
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
grouped by section.

```ts
function scriptStages(
  run: RunView,
  view: Pick<SessionView, 'runs' | 'requests'>,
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

## SessionInputs

The session view's inputs, in reader order, for the runs a reader
subscribes to.

```ts
class SessionInputs extends Context.Service<
  SessionInputs,
  {
    /** A complete replay batch followed by ordered event, text, and local
     *  batches. A reader never observes a partially collected replay. */
    readonly read: (
      subscription: SessionSubscription,
    ) => Stream.Stream<readonly SessionViewInput[]>;
  }
>()('@texra-ai/worldline/session/SessionInputs')
```

## SessionSubscription

The request a session, a service or a renderer makes for view inputs.

```ts
type SessionSubscription = typeof SessionSubscriptionSchema.Type;
```

## SessionSubscriptionSchema

Where a view resumes reading. Each transcript has its own sequence
position, independent of the session's commit cursor.

```ts
const SessionSubscriptionSchema: Struct<{ readonly aggregates: $Array<Struct<{ readonly fromSeq: Int; readonly id: brand<String, "RunId">; }>>; readonly cursor: Int; readonly debug: Boolean; }>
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
const SessionViewInputSchema: Union<readonly [TaggedStruct<"event", { readonly event: Union<readonly [Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly grants: Struct<{ readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; }>; readonly identity: Union<readonly [Struct<{ readonly agent: NonEmptyString; readonly kind: Literal<"agent">; readonly tool: optional<NonEmptyString>; }>, Struct<{ readonly kind: Literal<"process">; readonly tool: NonEmptyString; }>, Struct<{ readonly kind: Literal<"script">; readonly title: NonEmptyString; }>]>; readonly maxCostUsd: NullOr<Finite>; readonly parent: NullOr<Struct<{ readonly call: NullOr<Struct<{ readonly awaited: Boolean; readonly callId: NonEmptyString; readonly card: NonEmptyString; }>>; readonly id: brand<String, "RunId">; readonly uid: String; }>>; readonly provenance: NullOr<Struct<{ readonly at: Int; readonly from: Struct<{ readonly id: brand<String, "RunId">; readonly uid: String; }>; }>>; readonly seq: Int; readonly takesFollowUps: Boolean; readonly type: Literal<"run.start">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly runIds: $Array<brand<String, "RunId">>; readonly seq: Int; readonly type: Literal<"run.removed">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly at: Int; readonly commit: Int; readonly kind: NonEmptyString; readonly plugin: NonEmptyString; readonly seq: Int; readonly type: Literal<"plugin.fact">; readonly unavailable: optional<String>; readonly value: Codec<Json, Json, never, never>; readonly version: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly type: Literal<"run.activate">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly binding: optional<Struct<{ readonly backend: NonEmptyString; readonly declinedRoutes: $Array<Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>>; }>>; commit: Int; readonly config: Union<readonly [Struct<{ readonly instruction: String; readonly model: optional<String>; readonly name: NonEmptyString; readonly workingDirectory: optional<String>; }>, Struct<{ readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly displayInstruction: optional<String>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly instruction: withDecodingDefault<String, never>; readonly label: String; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly model: String; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly code: NonEmptyString; readonly kind: Literal<"background">; readonly timeoutMs: optional<Int>; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; }>, Struct<{ readonly args: $Record<String, Codec<Json, Json, never, never>>; readonly kind: Literal<"program">; readonly name: NonEmptyString; }>]>>; readonly skills: optional<$Array<String>>; readonly system: withDecodingDefault<String, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly workingDirectory: optional<String>; }>]>; seq: Int; readonly type: Literal<"run.config">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly reason: Literals<readonly ["user", "released", "cap"]>; seq: Int; readonly type: Literal<"run.stop">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly error: optional<Union<readonly [Struct<{ readonly kind: Literals<readonly ["disk-full", "result-lost", "unexpected"]>; readonly message: String; }>, Struct<{ readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly partialText: optional<String>; readonly provider: optional<String>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly requestId: optional<String>; readonly source: Literal<"model">; readonly status: optional<Int>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly provider: optional<String>; readonly session: optional<Struct<{ readonly needsReauth: Boolean; readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; }>>; readonly source: Literal<"route">; }>]>; readonly kind: Literal<"model">; }>]>>; readonly outcome: Enum<{ readonly CANCELLED: "cancelled"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; readonly output: Struct<{ readonly files: $Array<String>; readonly response: String; readonly structured: optional<Codec<Json, Json, never, never>>; }>; seq: Int; readonly type: Literal<"run.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly by: Literals<readonly ["model", "user"]>; commit: Int; readonly description: String; seq: Int; readonly type: Literal<"run.description">; readonly usage: optional<Struct<{ readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly cachedInputTokens: optional<Int>; readonly cost: Finite; readonly inputTokens: Int; readonly outputTokens: Int; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usagePlan: optional<String>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[], "api-key"]>>; }>>; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly content: Union<readonly [Struct<{ readonly displayText: optional<String>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; readonly media: optional<$Array<Struct<{ readonly digest: String; readonly mimeType: NonEmptyString; readonly name: NonEmptyString; }>>>; readonly skills: optional<$Array<String>>; readonly text: String; }>, Struct<{ readonly delivery: Struct<{ readonly attributes: optional<$Array<Struct<{ readonly name: String; readonly value: String; }>>>; readonly exit: optional<Struct<{ readonly code: NullOr<Int>; readonly timedOut: Boolean; }>>; readonly family: String; readonly lines: optional<$Array<String>>; readonly message: optional<String>; readonly output: optional<Struct<{ readonly files: $Array<String>; readonly response: String; }>>; readonly response: optional<String>; readonly runId: String; readonly summary: optional<Struct<{ readonly costUsd: Finite; readonly durationMs: Int; readonly errorCause: NullOr<String>; readonly files: $Array<String>; readonly name: String; readonly outcome: Literals<readonly ["completed", "failed", "stopped"]>; readonly sectionCount: Int; readonly tally: Struct<{ readonly cancelled: Int; readonly failed: Int; readonly ok: Int; readonly skipped: Int; }>; }>>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; }>>; readonly wallTimeMs: optional<Finite>; }>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; }>, Struct<{ readonly control: Union<readonly [Struct<{ readonly kind: Literal<"compact">; }>, Struct<{ readonly kind: Literal<"model">; readonly model: NonEmptyString; }>]>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly due: Int; readonly kind: Literal<"self">; }>]>; }>]>; readonly followUpId: NonEmptyString; readonly holdUntil: optional<Literal<"turn">>; seq: Int; readonly type: Literal<"followup.queued">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly disposition: Literals<readonly ["turn", "answered", "applied", "dropped"]>; readonly followUpId: NonEmptyString; seq: Int; readonly type: Literal<"followup.consumed">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly answeredBy: Union<readonly [Literal<"person">, Literals<readonly ["bash", "toolEdit", "superYolo"]>]>; at: Int; commit: Int; readonly payload: Union<readonly [Struct<{ readonly data: Struct<{ readonly addedLines: Int; readonly content: String; readonly path: String; readonly relativePath: String; readonly removedLines: Int; readonly sourceTool: String; }>; readonly kind: Literal<"toolEdit">; }>, Struct<{ readonly data: Struct<{ readonly command: String; readonly cwd: optional<String>; }>; readonly kind: Literal<"bash">; }>, Struct<{ readonly data: Struct<{ readonly digest: String; readonly native: Boolean; readonly path: String; readonly plugin: String; readonly review: $Array<String>; readonly version: optional<String>; }>; readonly kind: Literal<"pluginTrust">; }>, Struct<{ readonly data: Struct<{ readonly credentialSwitch: NullOr<Union<readonly [Struct<{ readonly kind: Literal<"decline-route">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; readonly route: Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>; }>, Struct<{ readonly kind: Literal<"new-key">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>]>>; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly partialText: optional<String>; readonly provider: optional<String>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly requestId: optional<String>; readonly source: Literal<"model">; readonly status: optional<Int>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly provider: optional<String>; readonly session: optional<Struct<{ readonly needsReauth: Boolean; readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; }>>; readonly source: Literal<"route">; }>]>; readonly model: String; }>; readonly kind: Literal<"retry">; }>, Struct<{ readonly data: Struct<{ readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly instruction: String; readonly label: String; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly model: String; readonly options: optional<NullOr<$Record<String, Codec<Json, Json, never, never>>>>; readonly script: optional<NullOr<Struct<{ readonly calls: $Array<Struct<{ readonly preview: String; readonly toolName: String; }>>; readonly source: String; readonly title: NullOr<String>; }>>>; readonly system: withDecodingDefault<String, never>; readonly task: Boolean; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly workingDirectory: optional<String>; }>; readonly kind: Literal<"proposal">; }>, Struct<{ readonly data: Struct<{ readonly plan: Struct<{ readonly objective: NonEmptyString; }>; }>; readonly kind: Literal<"planApproval">; }>, Struct<{ readonly data: Struct<{ readonly context: optional<String>; readonly questions: $Array<Struct<{ readonly allowFreeText: Boolean; readonly header: optional<String>; readonly multiSelect: Boolean; readonly options: $Array<Struct<{ readonly description: optional<String>; readonly label: NonEmptyString; }>>; readonly question: NonEmptyString; }>>; }>; readonly kind: Literal<"userQuestion">; }>]>; readonly requestId: NonEmptyString; seq: Int; readonly type: Literal<"request.opened">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly decision: Union<readonly [Struct<{ readonly action: Literal<"approve">; readonly edit: optional<Union<readonly [Struct<{ readonly contextFiles: optional<$Array<String>>; readonly inputFiles: optional<$Array<String>>; readonly instruction: optional<String>; readonly kind: Literal<"proposal">; readonly mediaFiles: optional<$Array<String>>; readonly model: optional<String>; }>, Struct<{ readonly content: String; readonly kind: Literal<"toolEdit">; }>]>>; }>, Struct<{ readonly action: Literal<"approve_and_goal">; readonly autoApproveAll: optional<Literal<true>>; }>, Struct<{ readonly action: Literal<"submit">; readonly answers: $Record<String, Union<readonly [String, $Array<String>]>>; }>, Struct<{ readonly action: Literal<"skip">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"retry">; readonly credentials: optional<Literal<"personal">>; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"reject">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"deny">; readonly reason: String; }>, Struct<{ readonly action: Literal<"cancel">; readonly cause: optional<String>; }>]>; readonly requestId: NonEmptyString; seq: Int; readonly type: Literal<"request.decided">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly snapshot: Struct<{ readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; }>; readonly type: Literal<"approval.policy">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly payload: Struct<{ readonly at: Literals<readonly ["turn.ready", "turn.begin", "turn.end", "waiting"]>; readonly turn: Int; }>; seq: Int; readonly type: Literal<"run.position">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly data: optional<Codec<Json, Json, never, never>>; readonly level: Enum<{ readonly DEBUG: "debug"; readonly ERROR: "error"; readonly INFO: "info"; readonly WARN: "warn"; }>; readonly message: String; readonly messageType: optional<Enum<{ CONTEXT_COMPACTION_ACTIVITY: "contextCompactionActivity"; CONTEXT_MANAGEMENT: "contextManagement"; DEFAULT: "default"; ERROR: "error"; MODEL_RESPONSE: "modelResponse"; PROGRESS_STATUS: "progressStatus"; THINKING: "thinking"; USER_MESSAGE: "userMessage"; WEB_SEARCH: "webSearch"; }>>; seq: Int; readonly type: Literal<"log">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly elided: optional<Int>; seq: Int; readonly stream: Literals<readonly ["stdout", "stderr"]>; readonly text: String; readonly type: Literal<"process.output">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; readonly attempt: optional<Int>; readonly card: optional<Struct<{ readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly badges: $Array<String>; readonly kind: Literal<"badges">; readonly label: String; }>, Struct<{ readonly files: $Array<Struct<{ readonly note: optional<String>; readonly path: String; }>>; readonly kind: Literal<"fileList">; readonly label: String; }>]>>; readonly title: String; }>>; commit: Int; readonly input: Codec<Json, Json, never, never>; readonly logId: String; readonly section: optional<String>; seq: Int; readonly stageId: optional<String>; readonly toolName: String; readonly type: Literal<"tool.start">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly log: optional<Struct<{ readonly card: optional<Struct<{ readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly badges: $Array<String>; readonly kind: Literal<"badges">; readonly label: String; }>, Struct<{ readonly files: $Array<Struct<{ readonly note: optional<String>; readonly path: String; }>>; readonly kind: Literal<"fileList">; readonly label: String; }>]>>; readonly title: String; }>>; readonly error: optional<String>; readonly exitCode: optional<Int>; readonly input: optional<Codec<Json, Json, never, never>>; readonly output: optional<Codec<Json, Json, never, never>>; readonly summary: optional<String>; readonly toolName: String; }>>; readonly logId: String; readonly result: optional<Union<readonly [Struct<{ readonly contextEdit: optional<Struct<{ readonly from: Int; readonly to: Int; readonly with: NonEmptyString; }>>; readonly edits: optional<$Array<Struct<{ readonly lineChanges: optional<Struct<{ readonly added: Int; readonly removed: Int; }>>; readonly path: String; readonly startLine: optional<Int>; }>>>; readonly endTurn: optional<Boolean>; readonly files: optional<$Array<Struct<{ readonly description: optional<String>; readonly mimeType: String; readonly path: String; }>>>; readonly output: optional<String>; readonly reuseKey: optional<NonEmptyString>; readonly reusedFrom: optional<NonEmptyString>; readonly status: Literal<"executed">; readonly submitsOutput: optional<Literal<true>>; readonly summary: optional<String>; readonly userInstruction: optional<String>; readonly value: optional<Codec<Json, Json, never, never>>; }>, Struct<{ readonly error: NonEmptyString; readonly name: optional<NonEmptyString>; readonly status: Literal<"error">; readonly summary: optional<String>; readonly userInstruction: optional<String>; }>]>>; seq: Int; readonly skipped: optional<Literal<true>>; readonly stageId: optional<String>; readonly status: Enum<{ readonly COMPLETED: "completed"; readonly FAILED: "failed"; readonly IN_PROGRESS: "in_progress"; }>; readonly type: Literal<"tool.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; seq: Int; readonly type: Literal<"usage">; readonly usage: Struct<{ readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly cachedInputTokens: optional<Int>; readonly cost: Finite; readonly inputTokens: Int; readonly outputTokens: Int; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usagePlan: optional<String>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "glm-coding-plan-subscription" | "kimi-code-subscription" | "xai-subscription")[], "api-key"]>>; }>; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly contextWindow: Int; readonly inputTokens: Int; seq: Int; readonly type: Literal<"context.state">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly id: String; readonly kind: Literals<readonly ["thinking", "modelResponse"]>; seq: Int; readonly type: Literal<"stream.start">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly finalText: optional<String>; readonly id: String; seq: Int; readonly type: Literal<"stream.end">; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; at: Int; commit: Int; readonly cut: optional<Literals<readonly ["length", "content-filter"]>>; seq: Int; readonly text: String; readonly type: Literal<"response.finalized">; }>]>; readonly read: Literals<readonly ["listing", "aggregate", "all"]>; }>, TaggedStruct<"chunk", { readonly from: Int; readonly rowId: String; readonly runId: brand<String, "RunId">; readonly text: String; readonly to: Int; }>, TaggedStruct<"debug", { readonly enabled: Boolean; }>, TaggedStruct<"local", { readonly runsHere: $Array<brand<String, "RunId">>; }>, TaggedStruct<"subscriptions", { readonly set: $Array<Struct<{ readonly fromSeq: Int; readonly id: brand<String, "RunId">; }>>; }>, TaggedStruct<"replay.complete", { readonly existence: Struct<{ readonly checkedAggregateIds: $Array<brand<String, "RunId">>; readonly present: $Array<brand<String, "RunId">>; readonly unreadable: $Array<Struct<{ readonly reason: Literals<readonly ["damaged", "earlierBuild"]>; readonly runId: brand<String, "RunId">; }>>; }>; }>, TaggedStruct<"drained", { readonly cursor: Int; readonly existence: Struct<{ readonly checkedAggregateIds: $Array<brand<String, "RunId">>; readonly present: $Array<brand<String, "RunId">>; readonly unreadable: $Array<Struct<{ readonly reason: Literals<readonly ["damaged", "earlierBuild"]>; readonly runId: brand<String, "RunId">; }>>; }>; }>]>
```

## SessionViewUpdater

One session's view, and the state its updates keep beside it.

```ts
interface SessionViewUpdater {
  /** The view after every input applied so far. */
  readonly current: () => SessionView;
  /**
   * Apply one input, or a batch in order, and return the new view: the
   * previous one when nothing changed. A throw leaves the updater's state
   * partly advanced, so its owner discards it.
   */
  readonly apply: (
    input: SessionViewInput | readonly SessionViewInput[],
  ) => SessionView;
}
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
   *  `response.finalized` row; each reader words it. */
  readonly cut?: ResponseCut;
}
```

## SubscribeTranscripts

Subscribe `set`'s transcripts for the caller's scope; the handle replaces
the set in place. The view's set is the union over every subscriber.

```ts
type SubscribeTranscripts = (
  set: readonly TranscriptSubscription[],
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
type ToolDisplayKind = 'edit' | 'read' | 'write' | 'bash' | 'script';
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
  /** The call's attempt, from the second on (its card's `tool.start`). */
  readonly attempt?: number;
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
its width, a file link, an edit's diff), keeping its untruncated text for a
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
  readonly lineChanges?: { readonly added: number; readonly removed: number };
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
  readonly set: (
    next: readonly TranscriptSubscription[],
  ) => Effect.Effect<void>;
}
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
  | ProgressStatusRow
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
  /** Order in which the source row became printable, when it has finished. */
  readonly finalSeqNo?: number;
  readonly timestamp: number;
  readonly level: LogLevel;
  /** True when the row belongs to the verbose tier of its host's chrome. */
  readonly verbose?: boolean;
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
from ({@link TranscriptSubscriptionSchema}).

```ts
type TranscriptSubscription =
  (typeof TranscriptSubscriptionSchema)['Type'];
```

## TranscriptSubscriptionSchema

The aggregates whose transcripts the view holds, each with the seq its
history is read from. Every value of the set is a view input: an
aggregate entering it gets its `transcriptSeq` entry, one leaving it loses
its transcript.

```ts
const TranscriptSubscriptionSchema: Struct<{ readonly fromSeq: Int; readonly id: brand<String, "RunId">; }>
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

A message the run took: the person's own, or one a run or a
notification sent it.

```ts
interface UserRow extends TranscriptRowBase {
  readonly kind: 'user';
  /** Who sent it; absent on the person's own message. Every host draws a
   *  message with a sender as received from it, never as the person's. */
  readonly sender?: MessageSender;
  /** The message as its follow-up shows it (`followUpDisplay`): a delivery
   *  or notice is its summary, not its envelope. */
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
