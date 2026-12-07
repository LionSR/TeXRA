# `@texra-ai/worldline/schemas`

<!-- Generated from `packages/harness/src/schemas.ts` by `npm run docgen`; do not edit. -->

Browser-safe Effect Schemas, derived types, and pure read helpers for
`@texra-ai/worldline`.

> **Guide:** Read [Views, Transcripts & Renderers](/api/views-and-transcripts)
> and [Durable Protocol & Recovery](/api/durable-protocol) for how views,
> runtime requests, and approval policies work.

- **Session & run views**: [`SessionView`](#sessionview), [`RunView`](#runview),
  [`TranscriptView`](#transcriptview), [`PendingRequest`](#pendingrequest),
  and pure queries ([`acceptsFollowUp`](#acceptsfollowup),
  [`attentionOf`](#attentionof), [`sessionActivity`](#sessionactivity),
  [`descendantRuns`](#descendantruns), [`runActionRefusal`](#runactionrefusal)).
- **Commands & approvals**: [`RuntimeCommandSchema`](#runtimecommandschema)
  ([`RuntimeCommand`](#runtimecommand)), [`RequestDecision`](#requestdecision),
  [`OutcomeSchema`](#outcomeschema), [`RequestErrorSchema`](#requesterrorschema),
  [`ApprovalPolicySchema`](#approvalpolicyschema), [`resolveBypass`](#resolvebypass).
- **Run configurations & outcomes**: [`AgentConfigSchema`](#agentconfigschema),
  [`RunEndSchema`](#runendschema), [`RunIdSchema`](#runidschema),
  [`StartRequestSchema`](#startrequestschema).
- **Settings & trace export**: [`settingsCatalog`](#settingscatalog),
  the harness's setting rows ([`SettingRow`](#settingrow), each a
  [`StateKey`](#statekey)), [`TraceDocumentSchema`](#tracedocumentschema).

## acceptsFollowUp

Whether a run takes a follow-up at all, the one rule every host reads (it
decides whether the composer shows). A run launched taking none
(`takesFollowUps`) and a run whose rows this build cannot read take none;
a run still going or waiting takes one, as does a stopped agent with
saved steps, which a resume continues from its history, whoever launched
it: a run a run launched reports to its launcher when the resumed cycle
ends.

```ts
function acceptsFollowUp(run: RunView): boolean
```

## ACTIVATED_SKILLS_MAX

The most skills a run keeps activated; a newer activation displaces the
oldest.

```ts
const ACTIVATED_SKILLS_MAX: 20
```

## ActiveSkillSourceScope

Where a skill was found: bundled, the user's, the project's, another
agent tool's folder, or a custom root.

```ts
type ActiveSkillSourceScope =
  (typeof ActiveSkillSourceScopeSchema)['Type'];
```

## ActiveSkillSourceScopeSchema

Canonical skill-source scope vocabulary, shared with the skills loader
and the persisted disabled-source setting, so
a scope added here is representable everywhere.

```ts
const ActiveSkillSourceScopeSchema: Literals<readonly ["bundled", "user", "project", "interop", "custom"]>
```

## AGENT_SKILLS_ENABLED_SETTING

Whether agents receive the skills discovered from every source.

```ts
const AGENT_SKILLS_ENABLED_SETTING: { readonly key: "skills.enabled"; readonly slot: "config"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Enable skills for agents"; readonly description: "Include enabled skills in agent prompts (off by default)."; }
```

## AgentConfig

What a run is: its system text, its tools, its model and its label,
recorded on its `run.config` so a resume reads nothing else.

```ts
type AgentConfig = typeof AgentConfigSchema.Type;
```

## AgentConfigPayload

Partial agent configuration accepted before launch-time normalization.

```ts
type AgentConfigPayload = Partial<AgentConfig> &
  Pick<AgentConfig, 'label' | 'model'>;
```

## AgentConfigSchema

A run's launch configuration, as its `run.config` row records it.

```ts
const AgentConfigSchema: Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly model: String; readonly instruction: withDecodingDefault<String, never>; readonly displayInstruction: optional<String>; readonly skills: optional<$Array<String>>; readonly workingDirectory: optional<String>; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly kind: Literal<"background">; readonly code: NonEmptyString; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; readonly timeoutMs: optional<Int>; }>, Struct<{ readonly kind: Literal<"program">; readonly name: NonEmptyString; readonly args: $Record<String, Codec<Json, Json, never, never>>; }>]>>; }>
```

## AgentProposalRequest

A request to approve an agent the run proposes to start.

```ts
type AgentProposalRequest = typeof AgentProposalRequestSchema.Type;
```

## AgentRunListingEntry

A run a person started, as a history list shows it.

```ts
type AgentRunListingEntry = typeof AgentRunListingEntrySchema.Type;
```

## AgentRunListingEntrySchema

A run a person started themselves, as a history list shows it: an agent
run with no parent, with its record. Background processes and scripts
(`identity.kind`) and the runs an agent spawned, which belong to their
parent's transcript, are not listed; a lookup by explicit id reads the
run's records instead.

```ts
const AgentRunListingEntrySchema: Struct<{ readonly id: brand<String, "RunId">; readonly timestamp: String; readonly outcome: NullOr<Enum<{ readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }>>; readonly description: optional<String>; readonly continuation: Union<readonly [Struct<{ readonly kind: Literals<readonly ["continues", "finished"]>; }>, Struct<{ readonly kind: Literal<"blocked">; readonly cause: String; }>]>; readonly identity: Struct<{ readonly kind: Literal<"agent">; readonly agent: NonEmptyString; readonly tool: optional<NonEmptyString>; }>; readonly record: Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly model: String; readonly instruction: withDecodingDefault<String, never>; readonly displayInstruction: optional<String>; readonly skills: optional<$Array<String>>; readonly workingDirectory: optional<String>; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly kind: Literal<"background">; readonly code: NonEmptyString; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; readonly timeoutMs: optional<Int>; }>, Struct<{ readonly kind: Literal<"program">; readonly name: NonEmptyString; readonly args: $Record<String, Codec<Json, Json, never, never>>; }>]>>; }>; }>
```

## AnsweredBy

Who answers a request ({@link AnsweredBySchema}).

```ts
type AnsweredBy = typeof AnsweredBySchema.Type;
```

## appendTail

Append `chunk` to `current` and keep at most `maxChars` UTF-16 code
units, truncating at the head. The cap holds on `current` itself, so an
oversized starting value is trimmed even when `chunk` is empty.

```ts
function appendTail(
  current: string,
  chunk: string,
  maxChars: number,
): string
```

## APPROVAL_BYPASS_KINDS

The kinds of approval a run can stand granted: shell commands, tool
edits, and everything (`superYolo`).

```ts
const APPROVAL_BYPASS_KINDS: readonly ["bash", "toolEdit", "superYolo"]
```

## APPROVAL_POLICIES

The project's approval policies: `ask` asks a person before a gated
operation, `yolo` approves it.

```ts
const APPROVAL_POLICIES: readonly ["ask", "yolo"]
```

## APPROVAL_POLICY_DEFAULT

What a project that set no policy runs under: its agents' commands and
edits run without asking. A person narrows it to `ask`.

```ts
const APPROVAL_POLICY_DEFAULT: ApprovalPolicy
```

## APPROVAL_POLICY_SETTING

The approval policy. Strict on purpose: `settingEnumOptions` derives the
dropdown from a literal-list row, and the tolerant spelling belongs to
`parseApprovalPolicy`, which every reader of typed-in text (the env var,
`--approval-policy`, `/approval`, the dropdown) calls before a value ever
reaches this row.

```ts
const APPROVAL_POLICY_SETTING: { readonly key: "approvalPolicy"; readonly slot: "config"; readonly schema: withDecodingDefault<Literals<readonly ["ask", "yolo"]>, never>; readonly invalidValue: "ask"; readonly title: "Approval policy"; readonly description: "Whether agents ask before running shell commands and editing files."; readonly configTarget: "local"; readonly choices: { readonly ask: { readonly label: "Ask"; }; readonly yolo: { readonly label: "Auto-approve"; }; }; }
```

## ApprovalBypasser

Who bypasses a kind's prompts: a run's autonomous goal, or a human.

```ts
type ApprovalBypasser = 'goal' | 'human';
```

## ApprovalBypassKind

One of {@link APPROVAL_BYPASS_KINDS}.

```ts
type ApprovalBypassKind = (typeof APPROVAL_BYPASS_KINDS)[number];
```

## ApprovalGrants

A run's own approval grants ({@link ApprovalGrantsSchema}).

```ts
type ApprovalGrants = typeof ApprovalGrantsSchema.Type;
```

## ApprovalGrantSource

The rows a bypass is read from: each run's parent edge and its own
grants, as the session view folds them.

```ts
interface ApprovalGrantSource {
  readonly runs: ReadonlyMap<
    RunId,
    { readonly parentId: RunId | null; readonly grants: ApprovalGrants }
  >;
}
```

## ApprovalPolicy

One of {@link APPROVAL_POLICIES}.

```ts
type ApprovalPolicy = typeof ApprovalPolicySchema.Type;
```

## ApprovalPolicySchema

One of {@link APPROVAL_POLICIES}, as stored.

```ts
const ApprovalPolicySchema: Literals<readonly ["ask", "yolo"]>
```

## AssembleTraceResult

What a run's trace export answers ({@link AssembleTraceResultSchema}).

```ts
type AssembleTraceResult = typeof AssembleTraceResultSchema.Type;
```

## AssembleTraceResultSchema

What a run's trace export answers: the run's document and its record, or
why it has none.

```ts
const AssembleTraceResultSchema: Union<readonly [Struct<{ readonly status: Literal<"ok">; readonly trace: Struct<{ readonly runId: brand<String, "RunId">; readonly events: $Array<Union<readonly [Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.start">; readonly identity: Union<readonly [Struct<{ readonly kind: Literal<"agent">; readonly agent: NonEmptyString; readonly tool: optional<NonEmptyString>; }>, Struct<{ readonly kind: Literal<"process">; readonly tool: NonEmptyString; }>, Struct<{ readonly kind: Literal<"script">; readonly title: NonEmptyString; }>]>; readonly takesFollowUps: Boolean; readonly parent: NullOr<Struct<{ readonly id: brand<String, "RunId">; readonly uid: String; readonly call: NullOr<Struct<{ readonly callId: NonEmptyString; readonly card: NonEmptyString; readonly awaited: Boolean; }>>; }>>; readonly provenance: NullOr<Struct<{ readonly from: Struct<{ readonly id: brand<String, "RunId">; readonly uid: String; }>; readonly at: Int; }>>; readonly grants: Struct<{ readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; }>; readonly maxCostUsd: NullOr<Finite>; readonly seq: Int; readonly commit: Int; readonly at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.removed">; readonly runIds: $Array<brand<String, "RunId">>; readonly seq: Int; readonly commit: Int; readonly at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"plugin.fact">; readonly plugin: NonEmptyString; readonly kind: NonEmptyString; readonly version: Int; readonly value: Codec<Json, Json, never, never>; readonly unavailable: optional<String>; readonly seq: Int; readonly commit: Int; readonly at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.activate">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.config">; readonly config: Union<readonly [Struct<{ readonly name: NonEmptyString; readonly instruction: String; readonly workingDirectory: optional<String>; readonly model: optional<String>; }>, Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly model: String; readonly instruction: withDecodingDefault<String, never>; readonly displayInstruction: optional<String>; readonly skills: optional<$Array<String>>; readonly workingDirectory: optional<String>; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly kind: Literal<"background">; readonly code: NonEmptyString; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; readonly timeoutMs: optional<Int>; }>, Struct<{ readonly kind: Literal<"program">; readonly name: NonEmptyString; readonly args: $Record<String, Codec<Json, Json, never, never>>; }>]>>; }>]>; readonly binding: optional<Struct<{ readonly backend: NonEmptyString; readonly declinedRoutes: $Array<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; }>>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.stop">; readonly reason: Literals<readonly ["user", "released", "cap"]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.end">; readonly error: optional<Union<readonly [Struct<{ readonly kind: Literals<readonly ["disk-full", "result-lost", "unexpected"]>; readonly message: String; }>, Struct<{ readonly kind: Literal<"model">; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly requestId: optional<String>; readonly status: optional<Int>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly source: Literal<"model">; readonly provider: optional<String>; readonly partialText: optional<String>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly session: optional<Struct<{ readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; readonly needsReauth: Boolean; }>>; readonly source: Literal<"route">; readonly provider: optional<String>; }>]>; }>]>>; readonly outcome: Enum<{ readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }>; readonly output: Struct<{ readonly response: String; readonly files: $Array<String>; readonly structured: optional<Codec<Json, Json, never, never>>; }>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.description">; readonly description: String; readonly by: Literals<readonly ["model", "user"]>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; readonly cost: Finite; readonly cachedInputTokens: optional<Int>; readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[], "api-key"]>>; readonly usagePlan: optional<String>; readonly responseTimeMs: Finite; readonly provider: NonEmptyString; }>>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"followup.queued">; readonly content: Union<readonly [Struct<{ readonly text: String; readonly displayText: optional<String>; readonly media: optional<$Array<Struct<{ readonly mimeType: NonEmptyString; readonly digest: String; readonly name: NonEmptyString; }>>>; readonly skills: optional<$Array<String>>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly kind: Literal<"self">; readonly due: Int; }>]>; }>, Struct<{ readonly delivery: Struct<{ readonly family: String; readonly runId: String; readonly attributes: optional<$Array<Struct<{ readonly name: String; readonly value: String; }>>>; readonly exit: optional<Struct<{ readonly code: NullOr<Int>; readonly timedOut: Boolean; }>>; readonly wallTimeMs: optional<Finite>; readonly response: optional<String>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; }>>; readonly summary: optional<Struct<{ readonly name: String; readonly outcome: Literals<readonly ["completed", "failed", "stopped"]>; readonly sectionCount: Int; readonly tally: Struct<{ readonly ok: Int; readonly failed: Int; readonly cancelled: Int; readonly skipped: Int; }>; readonly costUsd: Finite; readonly durationMs: Int; readonly files: $Array<String>; readonly errorCause: NullOr<String>; }>>; readonly lines: optional<$Array<String>>; readonly output: optional<Struct<{ readonly response: String; readonly files: $Array<String>; }>>; readonly message: optional<String>; }>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly kind: Literal<"self">; readonly due: Int; }>]>; }>, Struct<{ readonly control: Union<readonly [Struct<{ readonly kind: Literal<"compact">; }>, Struct<{ readonly kind: Literal<"model">; readonly model: NonEmptyString; }>]>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly kind: Literal<"self">; readonly due: Int; }>]>; }>]>; readonly holdUntil: optional<Literal<"turn">>; readonly followUpId: NonEmptyString; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"followup.consumed">; readonly followUpId: NonEmptyString; readonly disposition: Union<readonly [Struct<{ readonly kind: Literal<"turn">; readonly turn: Int; }>, Struct<{ readonly kind: Literal<"answered">; }>, Struct<{ readonly kind: Literal<"applied">; }>, Struct<{ readonly kind: Literal<"dropped">; readonly reason: Literals<readonly ["noop", "ended", "closed", "cancelled"]>; }>]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"request.opened">; readonly requestId: NonEmptyString; readonly payload: Union<readonly [Struct<{ readonly kind: Literal<"toolEdit">; readonly data: Struct<{ readonly path: String; readonly relativePath: String; readonly sourceTool: String; readonly addedLines: Int; readonly removedLines: Int; readonly content: String; }>; }>, Struct<{ readonly kind: Literal<"bash">; readonly data: Struct<{ readonly command: String; readonly cwd: optional<String>; }>; }>, Struct<{ readonly kind: Literal<"pluginTrust">; readonly data: Struct<{ readonly plugin: String; readonly version: optional<String>; readonly digest: String; readonly path: String; readonly native: Boolean; readonly review: $Array<String>; }>; }>, Struct<{ readonly kind: Literal<"retry">; readonly data: Struct<{ readonly model: String; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly requestId: optional<String>; readonly status: optional<Int>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly source: Literal<"model">; readonly provider: optional<String>; readonly partialText: optional<String>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly session: optional<Struct<{ readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; readonly needsReauth: Boolean; }>>; readonly source: Literal<"route">; readonly provider: optional<String>; }>]>; readonly credentialSwitch: NullOr<Union<readonly [Struct<{ readonly kind: Literal<"decline-route">; readonly route: Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>, Struct<{ readonly kind: Literal<"new-key">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>]>>; }>; }>, Struct<{ readonly kind: Literal<"proposal">; readonly data: Struct<{ readonly model: String; readonly instruction: String; readonly script: optional<NullOr<Struct<{ readonly title: NullOr<String>; readonly source: String; readonly calls: $Array<Struct<{ readonly toolName: String; readonly preview: String; }>>; }>>>; readonly workingDirectory: optional<String>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly options: optional<NullOr<$Record<String, Codec<Json, Json, never, never>>>>; readonly task: Boolean; }>; }>, Struct<{ readonly kind: Literal<"planApproval">; readonly data: Struct<{ readonly plan: Struct<{ readonly objective: NonEmptyString; }>; }>; }>, Struct<{ readonly kind: Literal<"userQuestion">; readonly data: Struct<{ readonly questions: $Array<Struct<{ readonly question: NonEmptyString; readonly header: optional<String>; readonly options: $Array<Struct<{ readonly label: NonEmptyString; readonly description: optional<String>; }>>; readonly multiSelect: Boolean; readonly allowFreeText: Boolean; }>>; readonly context: optional<String>; }>; }>]>; readonly answeredBy: Union<readonly [Literal<"person">, Literals<readonly ["bash", "toolEdit", "superYolo"]>]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"request.decided">; readonly requestId: NonEmptyString; readonly decision: Union<readonly [Struct<{ readonly action: Literal<"approve">; readonly edit: optional<Union<readonly [Struct<{ readonly kind: Literal<"proposal">; readonly model: optional<String>; readonly instruction: optional<String>; readonly inputFiles: optional<$Array<String>>; readonly contextFiles: optional<$Array<String>>; readonly mediaFiles: optional<$Array<String>>; }>, Struct<{ readonly kind: Literal<"toolEdit">; readonly content: String; }>]>>; }>, Struct<{ readonly action: Literal<"approve_and_goal">; readonly autoApproveAll: optional<Literal<true>>; }>, Struct<{ readonly action: Literal<"submit">; readonly answers: $Record<String, Union<readonly [String, $Array<String>]>>; }>, Struct<{ readonly action: Literal<"skip">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"retry">; readonly feedback: optional<String>; readonly credentials: optional<Literal<"personal">>; }>, Struct<{ readonly action: Literal<"reject">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"deny">; readonly reason: String; }>, Struct<{ readonly action: Literal<"cancel">; readonly cause: optional<String>; }>]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"approval.policy">; readonly snapshot: Struct<{ readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; }>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.position">; readonly payload: Struct<{ readonly at: Literals<readonly ["turn.ready", "turn.begin", "turn.end", "waiting"]>; readonly turn: Int; }>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"log">; readonly level: Enum<{ readonly ERROR: "error"; readonly WARN: "warn"; readonly INFO: "info"; readonly DEBUG: "debug"; }>; readonly message: String; readonly data: optional<Codec<Json, Json, never, never>>; readonly messageType: optional<Enum<{ THINKING: "thinking"; WEB_SEARCH: "webSearch"; MODEL_RESPONSE: "modelResponse"; USER_MESSAGE: "userMessage"; PROGRESS_STATUS: "progressStatus"; CONTEXT_COMPACTION_ACTIVITY: "contextCompactionActivity"; ERROR: "error"; CONTEXT_MANAGEMENT: "contextManagement"; DEFAULT: "default"; }>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"process.output">; readonly stream: Literals<readonly ["stdout", "stderr"]>; readonly text: String; readonly elided: optional<Int>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"tool.start">; readonly stageId: optional<String>; readonly logId: String; readonly toolName: String; readonly input: Codec<Json, Json, never, never>; readonly section: optional<String>; readonly attempt: optional<Int>; readonly card: optional<Struct<{ readonly title: String; readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly IN_PROGRESS: "in_progress"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly kind: Literal<"badges">; readonly label: String; readonly badges: $Array<String>; }>, Struct<{ readonly kind: Literal<"fileList">; readonly label: String; readonly files: $Array<Struct<{ readonly path: String; readonly note: optional<String>; }>>; }>]>>; }>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"tool.end">; readonly stageId: optional<String>; readonly logId: String; readonly status: Enum<{ readonly IN_PROGRESS: "in_progress"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; readonly result: optional<Union<readonly [Struct<{ readonly userInstruction: optional<String>; readonly status: Literal<"executed">; readonly output: optional<String>; readonly summary: optional<String>; readonly endTurn: optional<Boolean>; readonly edits: optional<$Array<Struct<{ readonly path: String; readonly lineChanges: optional<Struct<{ readonly added: Int; readonly removed: Int; }>>; readonly startLine: optional<Int>; }>>>; readonly value: optional<Codec<Json, Json, never, never>>; readonly reuseKey: optional<NonEmptyString>; readonly reusedFrom: optional<NonEmptyString>; readonly files: optional<$Array<Struct<{ readonly path: String; readonly mimeType: String; readonly description: optional<String>; }>>>; }>, Struct<{ readonly userInstruction: optional<String>; readonly status: Literal<"error">; readonly error: NonEmptyString; readonly name: optional<NonEmptyString>; readonly summary: optional<String>; }>]>>; readonly skipped: optional<Literal<true>>; readonly log: optional<Struct<{ readonly card: optional<Struct<{ readonly title: String; readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly IN_PROGRESS: "in_progress"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly kind: Literal<"badges">; readonly label: String; readonly badges: $Array<String>; }>, Struct<{ readonly kind: Literal<"fileList">; readonly label: String; readonly files: $Array<Struct<{ readonly path: String; readonly note: optional<String>; }>>; }>]>>; }>>; readonly error: optional<String>; readonly summary: optional<String>; readonly toolName: String; readonly userInstruction: optional<String>; readonly exitCode: optional<Int>; readonly input: optional<Codec<Json, Json, never, never>>; readonly output: optional<Codec<Json, Json, never, never>>; }>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"usage">; readonly usage: Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; readonly cost: Finite; readonly cachedInputTokens: optional<Int>; readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[], "api-key"]>>; readonly usagePlan: optional<String>; }>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"context.state">; readonly inputTokens: Int; readonly contextWindow: Int; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"stream.start">; readonly id: String; readonly kind: Literals<readonly ["thinking", "modelResponse"]>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"stream.end">; readonly id: String; readonly finalText: optional<String>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"response.finalized">; readonly text: String; readonly cut: optional<Literals<readonly ["length", "content-filter"]>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>]>>; }>; readonly record: Union<readonly [Struct<{ readonly name: NonEmptyString; readonly instruction: String; readonly workingDirectory: optional<String>; readonly model: optional<String>; }>, Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly model: String; readonly instruction: withDecodingDefault<String, never>; readonly displayInstruction: optional<String>; readonly skills: optional<$Array<String>>; readonly workingDirectory: optional<String>; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly kind: Literal<"background">; readonly code: NonEmptyString; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; readonly timeoutMs: optional<Int>; }>, Struct<{ readonly kind: Literal<"program">; readonly name: NonEmptyString; readonly args: $Record<String, Codec<Json, Json, never, never>>; }>]>>; }>]>; }>, Struct<{ readonly status: Literals<readonly ["no_record", "no_rows"]>; }>]>
```

## Attention

What wants this window: the requests it can answer (the badge), and since
`previous` (none without it) the new ones and the runs whose turn
finished.

```ts
interface Attention<Request> {
  readonly requests: readonly Request[];
  readonly arrived: readonly Request[];
  readonly finished: readonly RunView[];
}
```

## attentionOf

The one attention rule every host reads (the extension's badge and reveal,
the desktop's dock badge, notifications, and rail, the terminal's bell): a
pending request wants the user, and a run when its turn finishes, waiting
for the next message or at its outcome. A run that ends after waiting was
already announced, and a stop somebody asked for is not news.

```ts
function attentionOf<View extends SessionView>(
  view: View,
  previous?: SessionView,
): Attention<View['requests'][number]>
```

## BashRequest

A request to approve one shell command.

```ts
type BashRequest = typeof BashRequestSchema.Type;
```

## Cancelled

Nothing is left to tell the user: they cancelled the operation, or the
host has already told them why it did not go through. No refusal notice
is needed.

```ts
class Cancelled extends Schema.TaggedError<Cancelled>()(
  'Cancelled',
  {},
)
```

## causeChain

`err` followed by its `cause` chain, outermost first; a `Cause` reads as
the error it raised; an
`AggregateError`'s `errors` follow it before its cause, and an error
whose `reason` carries the cause (a `PlatformError`, a `SqlError`) is
followed by that cause. Shared traversal for messages and for
predicates whose fact may sit at any depth of a wrapped error.

```ts
function causeChain(err: unknown): unknown[]
```

## CHATGPT_CODEX_CONTEXT_WINDOW_SETTING

The ChatGPT-subscription input budget; unset, each model takes the window
the Codex backend grants it.

The stored unit is **thousands of tokens**, and the key says so. Every
budget in play is a round multiple of 1000 (272K, 400K, 872K), so a raw
token count is three zeros nobody wants to type and an off-by-1000 typo
lands inside the valid range instead of being rejected: `872` entered for
872,000 is a legal 872-token budget that puts every request over the limit,
and the failure then names a number the user never meant to set.

```ts
const CHATGPT_CODEX_CONTEXT_WINDOW_SETTING: { readonly key: "chatgptCodex.contextWindowK"; readonly slot: "config"; readonly schema: withDecodingDefault<NullOr<Int>, never>; readonly title: "Subscription input token budget (K tokens)"; readonly description: "Input token budget (in thousands, up to 872) for ChatGPT subscription routing. Leave empty to use each model's default."; }
```

## CHATGPT_PREFER_SUBSCRIPTION_SETTING

Route supported OpenAI models through your signed-in ChatGPT subscription instead of an API key (experimental).

```ts
const CHATGPT_PREFER_SUBSCRIPTION_SETTING: { readonly key: "chatgptCodex.preferSubscription"; readonly slot: "config"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "ChatGPT subscription"; readonly description: "Route supported OpenAI models through your signed-in ChatGPT subscription instead of an API key (experimental)."; }
```

## CHILD_RUN_CONCURRENCY_BUDGET_SETTING

How many native child model conversations one session runs at once.

```ts
const CHILD_RUN_CONCURRENCY_BUDGET_SETTING: { readonly key: "childRunConcurrencyBudget"; readonly slot: "config"; readonly schema: withDecodingDefault<Int, never>; readonly title: "Agents at once"; readonly description: "Maximum agents a task can run in parallel (0 uses your CPU count). Extra agents wait for a slot."; }
```

## childRuns

The runs `run` launched and the view holds under it, in launch order.

```ts
const childRuns: <Run extends RunView = { readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }>(view: { readonly runs: ReadonlyMap<string & Brand<"RunId">, Run>; }, run: Pick<{ readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }, "childIds">) => readonly Run[]
```

## collapseWhitespace

`text` on one line: every whitespace run one space, none at the ends.

```ts
function collapseWhitespace(text: string): string
```

## CompactionActivityData

One step of a compaction: started, or how it ended.

```ts
type CompactionActivityData =
  (typeof CompactionActivityDataSchema)['Type'];
```

## CompactionActivityOutcome

How a compaction ended: every state but `started`.

```ts
type CompactionActivityOutcome = Exclude<
  CompactionActivityData['state'],
  'started'
>;
```

## ConfigInspection

One key's stored values, by the scope that holds each.

```ts
type ConfigInspection<T = unknown> = Partial<
  Record<'globalValue' | 'workspaceValue', T>
>;
```

## ConfigTarget

Where a config write lands. `workspace` is the project's committable
config file (TeXRA's `.texra/config.json`), which a cloned repository
controls; `local` is this
user's private file for the workspace, under the storage root and never in
the project; `global` is the user's file for every workspace.

```ts
type ConfigTarget = 'global' | 'workspace' | 'local';
```

## ContextStateData

How full the context window is: the input tokens, the window, and
their ratio as a percentage.

```ts
type ContextStateData = typeof ContextStateDataSchema.Type;
```

## countLines

Count the number of lines in a string.
Handles both Unix (\n) and Windows (\r\n) line endings.
A trailing newline does not count as an extra line.

- `@example` countLines('a\nb\nc') // 3
  countLines('a\nb\nc\n') // 3 (trailing newline ignored)
  countLines('') // 0

```ts
function countLines(text: string): number
```

## CredentialSwitchSchema

The move onto the user's own credential that a failed model request
offers. It comes with the run's recorded failure, decided once from that
failure and the route the model was bound on; hosts render it and never
re-derive it from the error.

```ts
const CredentialSwitchSchema: Union<readonly [Struct<{ readonly kind: Literal<"decline-route">; readonly route: Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>, Struct<{ readonly kind: Literal<"new-key">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>]>
```

## DASHSCOPE_REGION_SETTING

Use the China region endpoint instead of the international one. Display name switches to "Bailian".

```ts
const DASHSCOPE_REGION_SETTING: { readonly provider: "dashscope"; readonly key: "dashscope.useChina"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Qwen China region (Bailian)"; readonly description: "Use the China region endpoint instead of the international one. Display name switches to \"Bailian\"."; readonly slot: "globalState"; }
```

## DatabaseAggregateClosed

A batch member targets an aggregate that is closed (deleted) or was
never created; nothing was written. The store's protocol, not the disk,
so it is never wrapped in `DatabaseWriteFailed`.

```ts
class DatabaseAggregateClosed extends Schema.TaggedError<DatabaseAggregateClosed>()(
  'DatabaseAggregateClosed',
  { aggregateId: RunIdSchema },
)
```

## DEBUG_MODE_SETTING

Transcript verbosity, its one meaning: the debug tier of the transcript
view and the detail of the payloads it shows. A log surface's own level
filter decides what that surface prints, so no producer reads this row to
widen or narrow a log; only a view build does.

```ts
const DEBUG_MODE_SETTING: { readonly key: "logger.debugMode"; readonly slot: "config"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Verbose transcript"; readonly description: "Show debug entries and full tool payloads in task transcripts."; }
```

## DeclinableUsageRoute

```ts
type DeclinableUsageRoute = typeof DeclinableUsageRouteSchema.Type;
```

## DeclinableUsageRouteSchema

The subscription routes a run can decline: llm's `PLAN_ROUTES`, whose
keys are stored spellings. A retry the user answered with their own
API key declines the route that ran out of quota, for that run only: the
choice is a fact of the run, not of the user's settings, so no preference
is rewritten and two concurrent runs cannot cancel each other's fallback.

```ts
const DeclinableUsageRouteSchema: Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>
```

## decodingDefault

Default an absent/`undefined` field to the encoded constant `value`.

```ts
function decodingDefault<S extends Schema.Top>(
  schema: S,
  value: S['Encoded'],
): Schema.withDecodingDefault<S>
```

## decodingDefaultType

Default an absent/`undefined` field to the decoded (`Type`) constant `value`.

```ts
function decodingDefaultType<S extends Schema.Top>(
  schema: S,
  value: S['Type'],
): Schema.withDecodingDefaultType<S>
```

## descendantRuns

Every run under `rootRunId`, parents first: the topology `childIds`
(root to leaf) and `ancestors` (leaf to root) already state on every row,
so a host walks the view's own facts instead of re-deriving them.

```ts
function descendantRuns(
  view: Pick<SessionView, 'runs'>,
  rootRunId: RunId | undefined,
  { includeRoot }: { includeRoot: boolean },
): readonly RunId[]
```

## DETAIL_SEPARATOR

What stands between a label and the detail that explains it
(`Retry — the model timed out`), in every host.

```ts
const DETAIL_SEPARATOR: " — "
```

## DISABLED_SKILL_SOURCES_SETTING

Enable or disable skill folders in this project. Imported folders (.agents, .claude, .codex, .gemini) start off.

```ts
const DISABLED_SKILL_SOURCES_SETTING: { readonly key: "skills.disabledSources"; readonly slot: "config"; readonly schema: withDecodingDefault<$Array<Literals<readonly ["bundled", "user", "project", "interop", "custom"]>>, never>; readonly title: "Skill sources"; readonly description: "Enable or disable skill folders in this project. Imported folders (.agents, .claude, .codex, .gemini) start off."; }
```

## DISABLED_SKILLS_SETTING

Enable or disable individual skills in this project.

```ts
const DISABLED_SKILLS_SETTING: { readonly key: "skills.disabled"; readonly slot: "config"; readonly schema: withDecodingDefault<$Array<String>, never>; readonly title: "Skills"; readonly description: "Enable or disable individual skills in this project."; }
```

## DispatchFacts

How one tool call of a response is dispatched ({@link DispatchFactsSchema}).

```ts
type DispatchFacts = typeof DispatchFactsSchema.Type;
```

## DisplayRow

A displayable row as read ({@link DisplayRowSchema}).

```ts
type DisplayRow = typeof DisplayRowSchema.Type;
```

## ensureError

Coerce any thrown value, or the `Cause` of a failed Effect, to an Error
instance.

```ts
function ensureError(err: unknown): Error
```

## entryDetail

What an entry carries beyond its line, one string each: its cause, then
its annotations other than the channel as one JSON object.

```ts
function entryDetail(
  entry: Pick<LogEntry, 'annotations'> & Partial<Pick<LogEntry, 'cause'>>,
): string[]
```

## entryLine

An entry as one line of text, `[channel] message`, for a host that
prints its entries as lines.

```ts
function entryLine(
  entry: Pick<LogEntry, 'message' | 'annotations'>,
): string
```

## escapeAttr

Escape for use inside a double-quoted HTML/XML attribute value.

```ts
function escapeAttr(s: string): string
```

## escapeText

Escape XML/HTML text content (element bodies).

```ts
function escapeText(s: string): string
```

## ExportNode

One node of a run's conversation as an export reads it.

```ts
type ExportNode = typeof ExportNodeSchema.Type;
```

## ExportNodeSchema

One node of a run's conversation as an export reads it.

```ts
const ExportNodeSchema: Union<readonly [Struct<{ readonly kind: Literal<"user-message">; readonly parts: $Array<Union<readonly [Struct<{ readonly type: Literal<"text">; readonly text: String; }>, Struct<{ readonly type: Literal<"attachment">; readonly attachmentType: Literals<readonly ["image", "document"]>; }>]>>; }>, Struct<{ readonly kind: Literal<"assistant-text">; readonly text: String; }>, Struct<{ readonly kind: Literal<"thinking">; readonly text: String; }>, Struct<{ readonly kind: Literal<"tool-call">; readonly name: String; readonly input: Unknown; }>, Struct<{ readonly kind: Literal<"tool-result">; readonly text: String; readonly value: optional<Codec<Json, Json, never, never>>; }>, Struct<{ readonly kind: Literal<"web-search">; readonly query: String; }>]>
```

## extractErrorMessage

Extract error message from Error objects or strings.
Returns `undefined` if the value is neither an Error nor a non-empty string.

Use this when you need optional extraction. For a guaranteed string, use
{@link toErrorMessage}.

```ts
function extractErrorMessage(err: unknown): string | undefined
```

## FACT_SEPARATOR

What stands between two facts printed on one line, in every host.

```ts
const FACT_SEPARATOR: " · "
```

## factName

The name of the fact kind `plugin` declares as `kind`.

```ts
const factName: (fact: { readonly plugin: string; readonly kind: string; }) => string & Brand<"FactName">
```

## FactName

{@link FactNameSchema}'s value.

```ts
type FactName = typeof FactNameSchema.Type;
```

## fencedBlock

`body` in a fenced code block whose fence is longer than the longest
backtick run in it: a fence closes only on a run at least as long as the
one that opened it, so a body holding its own fences (a diff of a Markdown
file, a tool's output) cannot end the block early.

```ts
function fencedBlock(body: string, info = ''): string
```

## FileFieldsSchema

The three canonical `*Files` list fields of a run's launch, each
defaulting to `[]` when absent.

```ts
const FileFieldsSchema: Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; }>
```

## FileLocation

Where a file is: in the workspace, in a run's storage, or outside both.

```ts
type FileLocation = typeof FileLocationSchema.Type;
```

## fileLocationDisplayPath

How a location reads as a path: workspace and run-storage files by their
relative path — that is how the user and the agent's file tools refer to
them — and external files by their absolute path, the only path they have.

This doubles as a location's comparable identity: two locations naming the
same file agree here, so output-to-base maps key on it.

```ts
function fileLocationDisplayPath(location: FileLocation): string
```

## FileLocationSchema

Discriminated union of all file location types

```ts
const FileLocationSchema: Union<readonly [Struct<{ readonly kind: Literal<"workspace">; readonly absolutePath: String; readonly relativePath: String; }>, Struct<{ readonly kind: Literal<"runStorage">; readonly absolutePath: String; readonly relativePath: String; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"external">; readonly absolutePath: String; }>]>
```

## filePathOfFileUrl

The file path a `file:` URL names, or `null` when `url` is not one or its
percent-escapes are malformed. A Windows drive path follows one extra
slash, and a network share's server is the host (`//server/share/x`);
`localhost` names this machine, as an empty host does.

- `@example` filePathOfFileUrl('file:///home/a%20b.pdf')   // '/home/a b.pdf'
  filePathOfFileUrl('file:///C:/Users/a.pdf')   // 'C:/Users/a.pdf'
  filePathOfFileUrl('file://server/share/a')    // '//server/share/a'

```ts
function filePathOfFileUrl(url: string): string | null
```

## FinishedToolResult

A call's result as its `tool.result` row stores it.

```ts
type FinishedToolResult = typeof FinishedToolResultSchema.Type;
```

## FollowUpContent

One follow-up: a message, a child run's delivery, or a control of the
run's own (a `/compact`, a model switch).

```ts
type FollowUpContent = typeof FollowUpContentSchema.Type;
```

## FollowUpControl

A request of the run's own a follow-up carries.

```ts
type FollowUpControl = Extract<
  FollowUpContent,
  { readonly control: unknown }
>['control'];
```

## FollowUpSender

Who sent a run a follow-up message.

```ts
type FollowUpSender = typeof FollowUpSenderSchema.Type;
```

## formatClippedList

The first `max` items of a list, then how many it leaves out
(`a, b, c +2 more`), so every clipped list reads the same.

```ts
function formatClippedList(
  items: readonly string[],
  max: number,
): string
```

## formatCompactDuration

Compact duration capped at two units (`45s`, `3m 5s`, `1h 1m`).

Floored to whole seconds; zero, negative and sub-second durations read
`0s` (elapsed displays start from zero: goal timings, server uptime). The
largest unit is the day (`365d 2h`).

```ts
function formatCompactDuration(durationMs: number): string
```

## formatCompactTokenCount

Format token counts for compact usage displays.

Token displays intentionally stay raw until they exceed 4096, the common
small-context threshold where an abbreviated number starts buying space. Once
k-format rounding would print `1000k`, switch to `M` instead.

```ts
function formatCompactTokenCount(tokens: number): string
```

## formatCostUsd

Format a USD cost value as a display string with three decimal places.
e.g. `0.012` → `'$0.012'`

```ts
function formatCostUsd(cost: number): string
```

## formatCount

A count with English thousands separators (`200,000`). Model-facing text
reads the same on every host, whatever its locale.

```ts
function formatCount(count: number): string
```

## formatError

Format an error with a prefix for logging or user messages.

```ts
function formatError(prefix: string, err: unknown): string
```

## formatHunkLines

Hunks as unified-diff text lines, each preceded by its header. One header
policy: a `,1` range is omitted, the form `diff -u` and `git diff` emit.

```ts
function formatHunkLines(hunks: ToolEditContent['hunks']): string[]
```

## formatIssuesForDiagnostics

Flatten a schema failure's issue tree into one row per leaf issue: the
dotted path of the field and the message, which a malformed-payload
diagnostic names the fields by.

```ts
function formatIssuesForDiagnostics(
  error: Schema.SchemaError,
): FormattedIssue[]
```

## formatResetDuration

A coarse wait (`1d 20h`, `20h 22m`, `5m`), as a used-up plan's reset is
worded: two units at most, whole minutes, and no minutes once it reaches a
day (two units alone would back-fill a zero hour with them, `1d 58m`); under a
minute is `less than a minute`.

```ts
function formatResetDuration(durationMs: number): string
```

## formatResultCount

Format a result count with proper pluralization.
Example: formatResultCount(3, 'result') returns "3 results"

```ts
function formatResultCount(
  count: number,
  singular: string,
  plural?: string,
): string
```

## FormattedIssue

One schema issue: the dotted path of the field and the issue's message.

```ts
interface FormattedIssue {
  readonly path: string;
  readonly message: string;
}
```

## formatUtcSecond

A time, in epoch milliseconds, in UTC to the second
(`2026-11-20 09:15:02`): what a listing or a log row shows.

```ts
const formatUtcSecond: (millis: number) => string
```

## formatWallTime

A wall time in seconds to one decimal (`1.2s`), as a child run's
delivery and summary and a shell command's result read it.

```ts
function formatWallTime(durationMs: number): string
```

## formatWordList

Items as an English list joined by `and` or `or` (`a`, `a or b`,
`a, b, or c`), so every sentence that names several things reads the same.

```ts
function formatWordList(
  items: Iterable<string>,
  conjunction: keyof typeof WORD_LISTS,
): string
```

## generateRunId

Mint a run id: 12 lowercase hex chars (48 bits of entropy), the first
digits of a random UUID, every one of which is random. One of the two
minting sites (`callChildRunId` is the other), so the brand is applied here
and nowhere downstream. Any other random id is `crypto.randomUUID()`.

```ts
function generateRunId(): RunId
```

## getBasename

Extract the base name (filename) from a file path.
Handles platform-specific separators (\ on Windows, / on Unix).

- `@example` getBasename('/home/user/document.pdf') // returns 'document.pdf'
  getBasename('C:\\Users\\file.txt')     // returns 'file.txt'
  getBasename('/path/to/')               // returns 'to'
  getBasename('/')                       // returns ''

```ts
function getBasename(filePath: string | undefined | null): string
```

## getFileStem

Basename without its final extension (`'notes'` for `'dir/notes.md'`).
Dotfiles keep their name (`'.gitignore'` → `'.gitignore'`).

```ts
function getFileStem(filePath: string | undefined | null): string
```

## getModelLabel

Resolve a persisted model id to its static user-facing catalogue label.

```ts
function getModelLabel(model: string): string
```

## getProposalFileGroups

A proposal's input, context and media files as the labeled groups
every surface lists.

```ts
function getProposalFileGroups(
  data: ProposalFileFields,
): ProposalFileGroup[]
```

## GIT_AUTHOR_EMAIL_SETTING

The email beside {@link GIT_AUTHOR_NAME_SETTING}, by the same rule.

```ts
const GIT_AUTHOR_EMAIL_SETTING: { readonly key: "git.authorEmail"; readonly slot: "repoState"; readonly schema: UndefinedOr<NonEmptyString>; readonly title: "Agent commit email"; readonly description: "Author and committer email used for agent-authored commits when commit marking is enabled."; }
```

## GIT_AUTHOR_NAME_SETTING

The identity agent-authored commits carry while commit marking is on. The
harness names none: an app's catalog supplies its own (`settingsCatalog`'s
`defaults`), and while neither the person nor the app names one, commits
keep git's own identity. `.min(1)` so a blank value is rejected at the
write boundary.

```ts
const GIT_AUTHOR_NAME_SETTING: { readonly key: "git.authorName"; readonly slot: "repoState"; readonly schema: UndefinedOr<NonEmptyString>; readonly title: "Agent commit author"; readonly description: "Author and committer name used for agent-authored commits when commit marking is enabled."; }
```

## GIT_MARK_COMMITS_SETTING

Attribute agent-authored git commits to the agent commit author so they are distinguishable from your own commits.

```ts
const GIT_MARK_COMMITS_SETTING: { readonly key: "git.markCommits"; readonly slot: "repoState"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Mark agent commits"; readonly description: "Attribute agent-authored git commits to the agent commit author so they are distinguishable from your own commits."; }
```

## GLM_CODING_PLAN_SETTING

Use your GLM API key with GLM Coding Plan quota tracking (ignored with a custom endpoint).

```ts
const GLM_CODING_PLAN_SETTING: { readonly key: "glm.codingPlan"; readonly slot: "globalState"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "GLM Coding Plan"; readonly description: "Use your GLM API key with GLM Coding Plan quota tracking (ignored with a custom endpoint)."; }
```

## GLM_REGION_SETTING

Use the China region endpoint instead of the international one. Enabled by default. API keys work with either endpoint.

```ts
const GLM_REGION_SETTING: { readonly provider: "glm"; readonly key: "glm.useChina"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "GLM China region"; readonly description: "Use the China region endpoint instead of the international one. Enabled by default. API keys work with either endpoint."; readonly slot: "globalState"; }
```

## GOAL_MAX_COST_SETTING

What a goal's rounds may spend before it pauses instead of starting another
round; `0` disables the cap. Read when the goal launches, into its script.
Global: a committed project config must not raise or remove the user's cap.

```ts
const GOAL_MAX_COST_SETTING: { readonly key: "goal.maxCostUsd"; readonly slot: "config"; readonly schema: withDecodingDefault<Number, never>; readonly configTarget: "global"; readonly title: "Goal spend cap (USD)"; readonly description: "Maximum spend (USD) across rounds before an autonomous goal pauses. Set to 0 for no cap."; }
```

## GOAL_STRATEGY_SETTING

The script module whose `goal` export a plan run as a goal calls. The
default is the goal plugin's own module; a `scriptModules` entry of any
plugin that is on may replace it. Read when the goal launches. Global, as
the cap is: the strategy is what checks the cap, so a committed project
config must not pick one that ignores it.

```ts
const GOAL_STRATEGY_SETTING: { readonly key: "goal.strategy"; readonly slot: "config"; readonly schema: withDecodingDefault<String, never>; readonly configTarget: "global"; readonly title: "Goal strategy"; readonly description: "Built-in script module (`builtIn:<name>`) that controls autonomous goal rounds and stopping."; }
```

## GoalResultSchema

A goal's result: what its strategy, the `goal` export of the script
module the `goal.strategy` setting names, returns, and so the structured
output its run ends with. `completed` when the strategy judged the
objective met (the default strategy: a round claimed it done and a judge
found no requirement `failed`; its `unverified` claims are for a person
to check), `paused` with the reason otherwise. A pause is a result, not a
waiting run: work continues through a new goal or a new turn.

```ts
const GoalResultSchema: Union<readonly [Struct<{ readonly rounds: Int; readonly spent: Finite; readonly report: String; readonly claims: optionalKey<Codec<Json, Json, never, never>>; readonly outcome: Literal<"completed">; }>, Struct<{ readonly rounds: Int; readonly spent: Finite; readonly report: String; readonly claims: optionalKey<Codec<Json, Json, never, never>>; readonly outcome: Literal<"paused">; readonly pause: Union<readonly [Struct<{ readonly reason: Literal<"needs_user">; }>, Struct<{ readonly reason: Literal<"round_failed">; readonly error: Struct<{ readonly name: String; readonly message: String; }>; }>, Struct<{ readonly reason: Literal<"no_verdict">; readonly response: String; }>, Struct<{ readonly reason: Literal<"judge_failed">; readonly error: Struct<{ readonly name: String; readonly message: String; }>; }>, Struct<{ readonly reason: Literal<"spend_cap">; readonly maxCostUsd: Finite; }>]>; }>]>
```

## GOOGLE_INTERACTIONS_SERVER_STATE_SETTING

Keep conversation state on Google's servers so each turn sends only new messages. Turn off to resend the full history each turn.

```ts
const GOOGLE_INTERACTIONS_SERVER_STATE_SETTING: { readonly key: "model.useGoogleInteractionsServerState"; readonly slot: "config"; readonly schema: withDecodingDefault<Boolean, never>; readonly configTarget: "global"; readonly title: "Server-side conversation state"; readonly description: "Keep conversation state on Google's servers so each turn sends only new messages. Turn off to resend the full history each turn."; }
```

## HARNESS_INSTRUCTION_KEY

The instruction keys the harness itself emits as
{@link RequestShowInstructionPayload.key}. A key names the notice for the
host's "never remind again" state; an embedder decides what each of these
offers beside the message (TeXRA: the buttons that set a key or open a
guide, and whether it can be silenced). An embedder's own notices use keys
of their own.

```ts
const HARNESS_INSTRUCTION_KEY: { readonly MISSING_API_KEY: "missingApiKey"; readonly MODEL_NOT_RECOGNIZED: "modelNotRecognized"; }
```

## HarnessInstructionKey

The key of an instruction notice the harness raises.

```ts
type HarnessInstructionKey =
  (typeof HARNESS_INSTRUCTION_KEY)[keyof typeof HARNESS_INSTRUCTION_KEY];
```

## HarnessRowKey

The key of each of the harness's rows: what an app's table of where it
shows them is total over.

```ts
type HarnessRowKey = (typeof HARNESS_SETTINGS)[number]['key'];
```

## hasExtension

Whether a path has the given extension, ignoring case.

- `@example` hasExtension('notes.md', '.md') // true
  hasExtension('Notes.MD', '.md') // true
  hasExtension('notes.pdf', '.md') // false

```ts
function hasExtension(filePath: string, extension: string): boolean
```

## hasSavedSteps

Whether the run has saved steps to continue from: a turn under way
(`turn`) or a finished one (`forkPoint`). A run whose first activation
has taken no loop step has none.

```ts
const hasSavedSteps: (run: Pick<{ readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }, "turn" | "forkPoint">) => boolean
```

## HELPER_MODEL_SETTING

No default here: absent means none is configured, and a helper call uses
the run's own model. An app names its own (`settingsCatalog`'s
`defaults`).

```ts
const HELPER_MODEL_SETTING: { readonly key: "helperModel"; readonly slot: "globalState"; readonly schema: UndefinedOr<NonEmptyString>; readonly title: "Helper model"; readonly description: "Model for quick helper steps like task titles and small fixes."; }
```

## InputHistoryRecord

One line a person sent, and when, as the global store's input history
keeps it.

```ts
type InputHistoryRecord = typeof InputHistoryRecordSchema.Type;
```

## InstalledPluginSchema

One installed plugin, persisted as a row of the `plugins.installed`
state: the one install record every host reads and writes (a CLI's
plugin command, a settings page). The plugin keeps its own manifest
(`.claude-plugin/plugin.json` or `.codex-plugin/plugin.json`); this row is
where it lives, whether it is
enabled, the trust given to it, and what stands in for a manifest the
plugin does not have (the marketplace entry's skill directories, version
and description).

`name` takes the skill-name grammar, which also makes it a safe single path
segment for the managed `plugins/<name>` directory. `commit` is set exactly
when the harness fetched the plugin with git and owns its directory; a local
plugin is referenced in place and has none.

```ts
const InstalledPluginSchema: Struct<{ readonly name: decodeTo<String, String, never, never>; readonly source: NonEmptyString; readonly ref: optional<NonEmptyString>; readonly commit: optional<String>; readonly path: NonEmptyString; readonly skills: $Array<NonEmptyString>; readonly version: optional<String>; readonly description: optional<String>; readonly enabled: Boolean; readonly trust: optional<Struct<{ readonly version: NullOr<String>; readonly digest: String; }>>; }>
```

## isEmptyUsage

Whether usage stats are all zeros (effectively empty).

```ts
function isEmptyUsage(usage: TokenUsageStats): boolean
```

## isInterrupted

Whether the run was cut while it worked: it has not ended, nobody
drives it, and it does not stand between turns. A resume continues it.
A run left waiting for its next message is not interrupted, whoever
held it: nothing of it was in flight, and that message continues it.

```ts
const isInterrupted: (run: Pick<{ readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }, "outcome" | "position" | "holder">) => boolean
```

## isLive

Whether this process holds the run and it is not idle (`isIdle`):
working a turn, waiting on the user inside one, or held before its first
activation. The one reading of a running run every count uses: a
run's `rollup` and the session's.

```ts
const isLive: (run: Pick<{ readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }, "position" | "approval" | "holder">) => boolean
```

## isModelOptionAvailable

Whether an option row can be run as shipped. Its `availability` was
resolved when the options were read; this only reads that verdict.

```ts
function isModelOptionAvailable(model: {
  readonly availability: ModelAvailabilityKind;
}): boolean
```

## isPlainAgentIdentity

Whether an identity denotes a native agent rather than an external CLI.

```ts
function isPlainAgentIdentity(
  identity: RunIdentity | null | undefined,
): boolean
```

## isRunId

Whether a string is a run id, as {@link RunIdSchema} reads it.

```ts
const isRunId: <I>(input: I) => input is I & string & Brand<"RunId">
```

## isSubscriptionAuthProvider

Whether `id` names one of {@link SUBSCRIPTION_AUTH_PROVIDERS}.

```ts
const isSubscriptionAuthProvider: (id: string) => id is "chatgpt" | "grok"
```

## isUnreadable

Whether this build cannot read the run's rows (`RunNoticeSchema`).

```ts
const isUnreadable: (run: Pick<{ readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }, "statusNotice">) => boolean
```

## isWorking

Whether the run is working a turn in this process right now (a pending
approval or question is still the turn's).

```ts
const isWorking: (run: Pick<{ readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }, "position" | "holder">) => boolean
```

## joinFacts

Facts on one line (`3 agents · 1 needs you`), leaving out the absent and
empty ones, so a caller lists each fact with its condition and no filter.

```ts
function joinFacts(
  facts: readonly (string | false | null | undefined)[],
): string
```

## KIMI_CODE_PREFER_SETTING

Route dual-backend Kimi models (K3) through Kimi Code when a Kimi Code API key is set.

```ts
const KIMI_CODE_PREFER_SETTING: { readonly key: "kimiCode.prefer"; readonly slot: "globalState"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Kimi Code subscription"; readonly description: "Route dual-backend Kimi models (K3) through Kimi Code when a Kimi Code API key is set."; }
```

## LaunchApproval

What a launch asks of its run's approvals ({@link LaunchApprovalSchema}).

```ts
type LaunchApproval = typeof LaunchApprovalSchema.Type;
```

## LaunchNoticeSchema

The notice a refused launch carries for its caller to show
(`LaunchRefused.notice`), as the presentation event and payload a host's
`emit` takes: the instruction for a model the build does not recognize.
The launch shows nothing itself; the caller shows this where it shows the
failure.

```ts
const LaunchNoticeSchema: Struct<{ readonly event: Literal<"requestShowInstruction">; readonly payload: Struct<{ readonly key: String; readonly message: String; }>; }>
```

## listingTypeOf

The listing type the session view keys `latest` by, from the kind's listing
class, or null for a kind the listing leaves out. `plugin.fact` holds several
kinds on one type, so it is read grouped by kind as well (`listingKeyOf`,
`Database`).

```ts
function listingTypeOf(
  event: Pick<SessionRowDraft, 'type'>,
): string | null
```

## LogLevel

A log row's level.

```ts
type LogLevel = typeof LogLevelSchema.Type;
```

## LogMessageType

A message type a `log` row carries ({@link LogMessageTypeSchema}).

```ts
type LogMessageType = typeof LogMessageTypeSchema.Type;
```

## MAX_IMAGE_DIMENSION_SETTING

Resize attached images larger than this dimension (width or height, in pixels).

```ts
const MAX_IMAGE_DIMENSION_SETTING: { readonly key: "maxImageDimension"; readonly slot: "config"; readonly schema: withDecodingDefault<Int, never>; readonly title: "Maximum image size (px)"; readonly description: "Resize attached images larger than this dimension (width or height, in pixels)."; }
```

## McpToolOutput

The output an MCP tool call reports (`McpToolOutputSchema`).

```ts
type McpToolOutput = typeof McpToolOutputSchema.Type;
```

## MediaAttachmentKind

An attachment's media kind: `image` or `document`.

```ts
type MediaAttachmentKind = typeof MediaAttachmentKindSchema.Type;
```

## MEMORY_ENABLED_SETTING

While on, a step with file tools is given the memory folders and shown
their indexes (`openStep`, `agent/runtime/loop/step.ts`).

```ts
const MEMORY_ENABLED_SETTING: { readonly key: "memory.enabled"; readonly slot: "globalState"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Enable memory"; readonly description: "Remember useful details across tasks."; }
```

## MESSAGE_TYPES

What a trace row's message is, which decides how a transcript shows it.

```ts
const MESSAGE_TYPES: { readonly THINKING: "thinking"; readonly TOOL_USE: "toolUse"; readonly WEB_SEARCH: "webSearch"; readonly MODEL_RESPONSE: "modelResponse"; readonly USER_MESSAGE: "userMessage"; readonly PROGRESS_STATUS: "progressStatus"; readonly CONTEXT_COMPACTION_ACTIVITY: "contextCompactionActivity"; readonly ERROR: "error"; readonly CONTEXT_MANAGEMENT: "contextManagement"; readonly DEFAULT: "default"; }
```

## MINIMAX_REGION_SETTING

Use the China region endpoint instead of the international one. API keys are region-specific — you must obtain a key from the matching region.

```ts
const MINIMAX_REGION_SETTING: { readonly provider: "minimax"; readonly key: "minimax.useChina"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "MiniMax China region"; readonly description: "Use the China region endpoint instead of the international one. API keys are region-specific — you must obtain a key from the matching region."; readonly slot: "globalState"; }
```

## MODEL_AVAILABILITY_STATUS

What a kind means: whether a run can use the model (a surface's words for
each kind are the app's). Declared once
here, next to the kind, so the answer is carried on the wire as the kind
alone and every host reads the same table instead of pre-fanned fields.

Written with `as const satisfies` so each `available` literal survives for
`computeModelOptions`'s derivation of the unavailable kinds, while a missing
or misshapen kind is still a compile error, and frozen to the depth it is
read at: the table crosses into every host that decides whether a model can
run, and `readonly` is compile-time only.

```ts
const MODEL_AVAILABILITY_STATUS: { readonly 'provider-key': { readonly available: true; }; readonly 'missing-key': { readonly available: false; }; readonly 'key-unreadable': { readonly available: false; }; readonly 'subscription-access': { readonly available: true; }; readonly retired: { readonly available: false; }; readonly unserved: { readonly available: false; }; readonly 'unknown-model': { readonly available: false; }; }
```

## MODEL_COMPACTION_THRESHOLD_SETTING

The share of the model's context window that triggers automatic
compaction; `0` disables it. No `configTarget`: both runtime readers
resolve the merged config value through `Settings.get`, so narrowing the
row to the global scope would hide (and block writes to) a workspace
override the runtime honors.

```ts
const MODEL_COMPACTION_THRESHOLD_SETTING: { readonly key: "model.compactionThresholdPercent"; readonly slot: "config"; readonly schema: withDecodingDefault<Number, never>; readonly title: "Compaction threshold"; readonly description: "Summarize earlier messages when a conversation reaches this percentage of the context limit (0 disables)."; }
```

## MODEL_RETRY_MAX_ATTEMPTS_SETTING

The number of automatic retries after the initial model request.

```ts
const MODEL_RETRY_MAX_ATTEMPTS_SETTING: { readonly key: "model.retry.maxAttempts"; readonly slot: "config"; readonly schema: withDecodingDefault<Int, never>; readonly title: "Automatic retries"; readonly description: "Automatic retries after a failed model request (0–5). Interrupted requests retry when resumed."; }
```

## ModelAvailabilityKind

Why a model option can or cannot run.

```ts
type ModelAvailabilityKind = typeof ModelAvailabilityKindSchema.Type;
```

## ModelAvailabilityKindSchema

Why a model option can or cannot run, as it travels on the wire.

```ts
const ModelAvailabilityKindSchema: Literals<readonly ["provider-key", "missing-key", "key-unreadable", "retired", "unserved", "subscription-access", "unknown-model"]>
```

## ModelBackend

Who serves a run's conversation ({@link ModelBackendSchema}).

```ts
type ModelBackend = typeof ModelBackendSchema.Type;
```

## ModelFailure

{@link ModelFailureSchema}'s value.

```ts
type ModelFailure = typeof ModelFailureSchema.Type;
```

## modelFailureMessage

A model call's failure in plain words, the one wording of the verdict for
every reader without copy of its own: a used-up plan says what ran out
and what to do; an overflowed window says why a retry cannot help; a
subscription session says its remedy; anything else is the vendor's
message under its status.

```ts
function modelFailureMessage(failure: ModelFailure): string
```

## MOONSHOT_REGION_SETTING

Use the China endpoint instead of the international one. Enabled by default. Keys are platform-specific: a key from one region does not work on the other.

```ts
const MOONSHOT_REGION_SETTING: { readonly provider: "moonshot"; readonly key: "moonshot.useChina"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Kimi/Moonshot China region"; readonly description: "Use the China endpoint instead of the international one. Enabled by default. Keys are platform-specific: a key from one region does not work on the other."; readonly slot: "globalState"; }
```

## needsUser

Whether the run or a run under it needs the user: a request of its own
waits here, it is interrupted, or a descendant needs the user.

```ts
function needsUser(
  run: RunView,
  runs: ReadonlyMap<RunId, RunView>,
): boolean
```

## NESTED_NOUNS

What a task started, by the kind of its run: the noun a count of them
takes, in the order a summary lists them.

```ts
const NESTED_NOUNS: Readonly<{ readonly agent: "agent"; readonly process: "command"; readonly script: "script"; }>
```

## NonNegativeIntSchema

A whole number that is zero or more: a count, a size, an offset.

```ts
const NonNegativeIntSchema: Int
```

## normalizeFilePath

Normalize a file path to forward slashes for consistent comparisons.

```ts
function normalizeFilePath(filePath: string): string
```

## offeredGrant

The run grant a request offers to turn on ("approve all in this
task"): the one that answers it, none for a person's, and none while
its run takes no grant (one no process holds, which the answer
resumes: a decision that carries a grant is rejected there). The one
reading every surface renders the offer from.

```ts
const offeredGrant: (request: { readonly answeredBy: "bash" | "toolEdit" | "superYolo" | "person"; }, run: { readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; } | null | undefined) => "bash" | "toolEdit" | "superYolo" | null
```

## OneBasedLineSchema

A 1-based editor coordinate (a line or a column), shown to a model as
`minimum: 1`. Distinct from `PositiveIntSchema`, whose `exclusiveMinimum: 0`
is the spelling the wire and persisted rows use for the same range.

```ts
const OneBasedLineSchema: Int
```

## OPENAI_FAST_TIER_SETTING

Use OpenAI's fast service tier on supported models (faster responses at a higher per-token price).

```ts
const OPENAI_FAST_TIER_SETTING: { readonly key: "model.openaiFastTier"; readonly slot: "config"; readonly schema: withDecodingDefault<Boolean, never>; readonly configTarget: "global"; readonly title: "Fast mode"; readonly description: "Use OpenAI's fast service tier on supported models (faster responses at a higher per-token price)."; }
```

## OutcomeSchema

What the runtime answers with: a typed value the host renders.

```ts
const OutcomeSchema: Union<readonly [Struct<{ readonly kind: Literal<"done">; }>, Struct<{ readonly kind: Literal<"followUp">; readonly status: Literals<readonly ["sent", "queued"]>; }>, Struct<{ readonly kind: Literal<"forked">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"preview">; readonly preview: NullOr<Struct<{ readonly originalContent: String; readonly proposedContent: String; readonly hunks: $Array<Struct<{ readonly oldStart: Int; readonly oldLines: Int; readonly newStart: Int; readonly newLines: Int; readonly lines: $Array<String>; }>>; readonly firstChangedLine: NullOr<Int>; }>>; }>]>
```

## parseApprovalPolicy

A typed-in policy, trimmed and lowercased, or `undefined` when it is
neither `ask` nor `yolo`.

```ts
function parseApprovalPolicy(input: string): ApprovalPolicy | undefined
```

## PendingRequest

A request a run waits on a person for, as `SessionView` lists it:
which run asks, the request's id, and its payload (`payload.kind` is
what is asked: a command, an edit, a plan, a retry, a question).

```ts
type PendingRequest = SessionView['requests'][number];
```

## Plan

A plan: one objective document, what to achieve, the approach and a
verifiable stopping condition.

```ts
type Plan = typeof PlanSchema.Type;
```

## PlanApprovalRequest

A request to approve the plan a run proposes.

```ts
type PlanApprovalRequest = (typeof PlanApprovalRequestSchema)['Type'];
```

## planOf

The plan the user last approved in `run` (its `RunView.facts`), if any.

```ts
function planOf(run: {
  readonly facts: Readonly<Record<string, unknown>>;
}): Plan | null
```

## PlanQuotaFailure

Why a plan's quota endpoint answered no usage windows.

```ts
type PlanQuotaFailure = typeof PlanQuotaFailureSchema.Type;
```

## PlanQuotaFailureSchema

Why a plan's quota endpoint answered no usage windows.

```ts
const PlanQuotaFailureSchema: Literals<readonly ["missing_credentials", "invalid_credentials", "request_failed", "malformed_response"]>
```

## planSummaryLine

One-line label for a plan document: its first line of prose. A markdown
heading (`### Objective`) names a section rather than the plan, so it
labels the plan, markers stripped, only when the plan has no prose.

```ts
function planSummaryLine(objective: string): string
```

## PluginTrustRequest

A request to trust an installed plugin, native code included.

```ts
type PluginTrustRequest = typeof PluginTrustRequestSchema.Type;
```

## pluralize

Return the singular or plural form of `singular` based on `count`.

```ts
function pluralize(
  count: number,
  singular: string,
  plural?: string,
): string
```

## PositiveIntSchema

A whole number that is one or more: a sequence number, a version, a
limit, a millisecond timestamp.

```ts
const PositiveIntSchema: Int
```

## previewLabel

Truncate `text` to a fixed preview width. Unlike {@link truncateSummary},
this does not collapse whitespace first, so a multi-line `text` (an agent
prompt, say) keeps its embedded newlines up to the budget — every call
site here already passes text that is one line in practice.

```ts
function previewLabel(text: string): string
```

## ProcessExit

How a process child ended: its exit code, null without one, and
whether it timed out.

```ts
type ProcessExit = typeof ProcessExitSchema.Type;
```

## programOf

The registered program the run opened on (its `name` and `args`), or
null for any other run. A program's run is a script that ends: its
value and its children's spend are its output, its end its record, and
it takes no later message. What its launch grants it (its tools, the
runs it starts, the files it hands them) follows from where the program
comes from ({@link programOrigin}).

```ts
const programOf: (config: { readonly name: string; readonly instruction: string; readonly workingDirectory?: string | undefined; readonly model?: string | undefined; } | { readonly model: string; readonly label: string; readonly script?: { readonly kind: "background"; readonly title: string; readonly tools: readonly string[]; readonly code: string; readonly timeoutMs?: number | undefined; } | { readonly kind: "program"; readonly name: string; readonly args: { readonly [x: string]: Json; }; } | undefined; readonly workingDirectory?: string | undefined; readonly instruction?: string | undefined; readonly inputFiles?: readonly string[] | undefined; readonly contextFiles?: readonly string[] | undefined; readonly mediaFiles?: readonly string[] | undefined; readonly system?: string | undefined; readonly tools?: readonly string[] | undefined; readonly toolScope?: "declared" | "topLevel" | undefined; readonly displayInstruction?: string | undefined; readonly skills?: readonly string[] | undefined; readonly outputSchema?: { readonly [x: string]: unknown; } | undefined; } | Pick<{ readonly model: string; readonly instruction: string; readonly inputFiles: readonly string[]; readonly contextFiles: readonly string[]; readonly mediaFiles: readonly string[]; readonly label: string; readonly system: string; readonly tools: readonly string[]; readonly script?: { readonly kind: "background"; readonly title: string; readonly tools: readonly string[]; readonly code: string; readonly timeoutMs?: number | undefined; } | { readonly kind: "program"; readonly name: string; readonly args: { readonly [x: string]: Json; }; } | undefined; readonly workingDirectory?: string | undefined; readonly toolScope?: "declared" | "topLevel" | undefined; readonly displayInstruction?: string | undefined; readonly skills?: readonly string[] | undefined; readonly outputSchema?: { readonly [x: string]: unknown; } | undefined; }, "script">) => { readonly kind: "program"; readonly name: string; readonly args: { readonly [x: string]: Json; }; } | null
```

## programOrigin

Where the program `name` comes from, which decides what its launch
grants its run:

| origin      | name              | its tools            | what it starts         | a child's files   |
| ----------- | ----------------- | -------------------- | ---------------------- | ----------------- |
| `listed`    | `<name>`          | fixed past switches  | approved by its launch | passed as written |
| `installed` | `<plugin>:<name>` | through the switches | approved by the review | resolved          |
| `own`       | `own:<name>`      | through the switches | asked about            | resolved          |

A `listed` program is one the app's plugin list registers: the app wrote
it. An `installed` one is read from an installed plugin's file, whose
programs a person reviewed when they enabled it, but whose text is not
the app's: its tools pass the user's switches, and the files it hands a
child are resolved as a model's script's are. An `own` one is a file the
agent wrote into its memory, which nobody reviewed: beside that, what it
starts is asked about under the approval policy as a model's own
script's is, and where no prompt can show, the tools that ask are
withheld from it.

```ts
const programOrigin: (name: string) => ProgramOrigin
```

## ProgramOrigin

Where a program comes from ({@link programOrigin}).

```ts
type ProgramOrigin = 'listed' | 'installed' | 'own';
```

## PROJECT_STORE_FORMAT

The project history format, shared by its filename and hosts that attach to a running service.

```ts
const PROJECT_STORE_FORMAT: "project-v1"
```

## ProposalEdit

A proposal approval's changes ({@link ProposalEditSchema}).

```ts
type ProposalEdit = typeof ProposalEditSchema.Type;
```

## ProposalFileFields

File fields shape consumed by {@link getProposalFileGroups} — the helper
behind every proposal file list (tool-row model, ProposalRequestPanel,
CLI AgentProposal modal, approval summaries).

```ts
interface ProposalFileFields {
  readonly inputFiles?: readonly string[];
  readonly contextFiles?: readonly string[];
  readonly mediaFiles?: readonly string[];
}
```

## ProposalFileGroup

One labeled list of a proposal's files.

```ts
interface ProposalFileGroup {
  label: string;
  files: readonly string[];
  /** When false, files are virtual paths that should not be opened via workspace file commands. */
  clickable: boolean;
}
```

## PROVIDER_ENDPOINT_SETTINGS

The custom-endpoint row of every backend provider, in catalog order.

```ts
const PROVIDER_ENDPOINT_SETTINGS: readonly ({ readonly id: "openai"; readonly key: "endpoint.openai.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "anthropic"; readonly key: "endpoint.anthropic.anthropic-messages"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "google"; readonly key: "endpoint.google.google-interactions"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "xai"; readonly key: "endpoint.xai.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "deepseek"; readonly key: "endpoint.deepseek.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "moonshot"; readonly key: "endpoint.moonshot.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "dashscope"; readonly key: "endpoint.dashscope.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "minimax"; readonly key: "endpoint.minimax.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "glm"; readonly key: "endpoint.glm.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; } | { readonly id: "meta"; readonly key: "endpoint.meta.openai-responses"; readonly schema: withDecodingDefault<String, never>; readonly title: `${string} endpoint`; readonly description: `Custom base URL for ${string} requests, which use the ${string}. Leave empty to use the default endpoint.`; readonly slot: "globalState"; })[]
```

## providerEndpointSetting

A provider's custom-endpoint row, if it offers one.

```ts
function providerEndpointSetting(
  provider: string,
): (typeof PROVIDER_ENDPOINT_SETTINGS)[number] | undefined
```

## providerRegionSetting

The region toggle of a provider, if the provider has two platforms.

```ts
function providerRegionSetting(
  provider: string,
): (typeof PROVIDER_REGION_SETTINGS)[number] | undefined
```

## ReadonlyDeep

A runtime value as a host or an embedder holds it: read-only all the
way down, every map, array, and record included. The value itself is not copied
(the session view publishes immutable levels); the type is what keeps a write
from reaching it. A primitive stays itself, so a branded id (a `RunId`)
is still that id.

```ts
type ReadonlyDeep<T> = T extends
  | string
  | number
  | boolean
  | bigint
  | symbol
  | null
  | undefined
  | ((...args: never[]) => unknown)
  ? T
  : T extends ReadonlyMap<infer K, infer V>
    ? ReadonlyMap<K, ReadonlyDeep<V>>
    : T extends ReadonlySet<infer V>
      ? ReadonlySet<ReadonlyDeep<V>>
      : T extends readonly (infer E)[]
        ? readonly ReadonlyDeep<E>[]
        : T extends object
          ? { readonly [P in keyof T]: ReadonlyDeep<T[P]> }
          : T;
```

## readTraceFacts

A parsed trace with each plugin fact checked as the store checks it,
against the harness's built-in fact kind (the goal's plan). A fact at
another version than its kind's, or whose value the kind's schema
rejects, throws, naming it, as does one of a kind its plugin retired:
the goal's, or one of `appRetired`, the app's plugins' retired kinds
(`Plugin.retiredFactKinds`). Any other fact is kept as written, marked
`unavailable`, as the store reads a fact no loaded plugin registers.

```ts
function readTraceFacts(
  document: TraceDocument,
  appRetired: readonly { readonly plugin: string; readonly kind: string }[],
): TraceDocument
```

## referencedAggregates

Aggregate identities introduced by a fact and its declared lifecycle
edges ({@link edgesOf}): its own and the parent it names.

```ts
function referencedAggregates(event: SessionRow): RunId[]
```

## Rejected

The runtime refused the request for a worded reason, which is also its
`message`, so a caller that only formats errors still shows why.

```ts
class Rejected extends Schema.TaggedError<Rejected>()('Rejected', {
  reason: Schema.String,
})
```

## replayInputs

A cold read as the view's inputs, in the reader's order: the debug
policy; the local snapshot, before the rows it describes (a run applied
before it reads as held by nothing, and the transcript rows an unheld run
finishes stay finished once it is known held); the listing; the
subscription set; the subscribed aggregates' rows; and the marker. The live
reader and an exported trace both answer a subscribe with it.

```ts
function replayInputs(read: {
  readonly debug: boolean;
  readonly runsHere: readonly RunId[];
  readonly listing: readonly DisplayRow[];
  readonly subscriptions: readonly TranscriptSubscription[];
  readonly aggregateRows: readonly DisplayRow[];
  readonly existence: Extract<
    SessionViewInput,
    { _tag: 'replay.complete' }
  >['existence'];
}): SessionViewInput[]
```

## RequestDecision

A person's or a host's answer to a request a run waits on.

```ts
type RequestDecision = typeof RequestDecisionSchema.Type;
```

## RequestError

How a runtime request fails: one of the tagged errors above.

```ts
type RequestError = typeof RequestErrorSchema.Type;
```

## RequestErrorSchema

How a runtime request fails: the classes themselves, which a wire
carries as they are. A bridge adds its own (a request it could not parse,
a handler that died) on its side.

```ts
const RequestErrorSchema: Union<readonly [typeof RunActive, typeof Unavailable, typeof Cancelled, typeof Rejected]>
```

## RequestKind

The one request kind vocabulary, read off the payload union. The
`request.opened` fact and every surface that lists pending requests key
off it, so a spelling that drifts fails to compile.

```ts
type RequestKind = RequestPayload['kind'];
```

## RequestPayload

A pending request's payload, as {@link RequestPayloadSchema} reads it.

```ts
type RequestPayload = typeof RequestPayloadSchema.Type;
```

## RequestShowErrorPayload

{@link RequestShowErrorPayloadSchema}'s value.

```ts
type RequestShowErrorPayload = typeof RequestShowErrorPayloadSchema.Type;
```

## RequestShowErrorPayloadSchema

Show an error message via a host notification.

```ts
const RequestShowErrorPayloadSchema: Struct<{ readonly message: String; readonly failure: optional<Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly requestId: optional<String>; readonly status: optional<Int>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly source: Literal<"model">; readonly provider: optional<String>; readonly partialText: optional<String>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly session: optional<Struct<{ readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; readonly needsReauth: Boolean; }>>; readonly source: Literal<"route">; readonly provider: optional<String>; }>]>>; }>
```

## RequestShowInstructionPayload

Show an instruction message.

```ts
interface RequestShowInstructionPayload {
  /** Names the notice: the host's suppression state, and what an embedder
   *  offers beside it ({@link HARNESS_INSTRUCTION_KEY} for the harness's). */
  key: string;
  message: string;
}
```

## resolveBypass

Who bypasses one kind's prompts for a run: the nearest run in its ancestry
(itself first) that decides the kind, by its autonomous goal's grant
(`goal`) or a human's value (`human` when on); `null` when nothing grants
it. Past a `parent` value only human values decide. The one reading of the
grants, for enforcement and every surface.

```ts
function resolveBypass(
  source: ApprovalGrantSource,
  runId: RunId,
  kind: ApprovalBypassKind,
): ApprovalBypasser | null
```

## ResponseCut

The limit that ended an answer early: the model's output budget
(`length`), or the provider's content filter.

```ts
type ResponseCut = typeof ResponseCutSchema.Type;
```

## ResumeRefusalSchema

Why a persisted run is not continued here: the one answer a resume, a
message to a run with no loop here, a run's records and its view give.
`finished` (nothing left to continue from), `unusableCheckpoint` (its saved state is
there but cannot be continued: never `finished`, which would say it ended
normally), `earlierBuild` (an earlier build wrote its rows),
`pluginUnavailable` (it holds a fact of `plugin`, which this process does
not load, `cause` the fact's reason: it continues once a process loads
it), or `notResumable` (it was deleted, or its input is closed).

```ts
const ResumeRefusalSchema: Union<readonly [Struct<{ readonly kind: Literal<"finished">; }>, Struct<{ readonly kind: Literal<"unusableCheckpoint">; }>, Struct<{ readonly kind: Literal<"earlierBuild">; readonly cause: String; }>, Struct<{ readonly kind: Literal<"pluginUnavailable">; readonly plugin: String; readonly cause: String; }>, Struct<{ readonly kind: Literal<"notResumable">; }>]>
```

## RetryRequest

A request to retry a failed model call, or to cancel it.

```ts
type RetryRequest = typeof RetryRequestSchema.Type;
```

## rollupOf

What `children` and their descendants count toward a parent's `rollup`:
the view's count over the run tree (each child's own `rollup` below it),
and the dispatch card's over the tree it lists (`below` recurses through
the children it lists instead). A child waiting between turns, held or
not, nothing asked of the user, has delivered its turn: it counts as
finished, not running.

```ts
function rollupOf(
  children: readonly RunView[],
  below = (child: RunView) => child.rollup,
): RunView['rollup']
```

## RUN_OUTCOME

Canonical terminal outcome of an agent run — the single fact "how did this
run end", decided exactly once at the run-lifecycle boundary. Current
production writers use these values for terminal run, stage-end, and run
state.

`cancelled` is a sibling of `failed`, never applied into it — a user stop is
not an error. This is the triad `ResultEvent.outcome` carries.

```ts
const RUN_OUTCOME: { readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }
```

## RunAction

Something a person may do to a run, which its view lists.

```ts
type RunAction = typeof RunActionSchema.Type;
```

## runActionRefusal

Why a run no longer takes `action`: the refusal every handler words.

```ts
function runActionRefusal(
  run: Pick<RunView, 'holder' | 'label'>,
  action: RunAction,
): string
```

## RunActive

A launch here holds the run this request would act on.

```ts
class RunActive extends Schema.TaggedError<RunActive>()('RunActive', {
  runId: RunIdSchema,
})
```

## runBypasses

Every kind's bypass for one run, as surfaces show it.

```ts
function runBypasses(
  source: ApprovalGrantSource,
  runId: RunId,
): Readonly<Record<ApprovalBypassKind, boolean>>
```

## RunEndError

Why a run ended failed ({@link RunEndErrorSchema}).

```ts
type RunEndError = typeof RunEndErrorSchema.Type;
```

## runEndErrorMessage

A run's failure in plain words: a model failure's verdict worded
({@link modelFailureMessage}), a local one's own words.

```ts
function runEndErrorMessage(error: RunEndError): string
```

## RunEndSchema

A run's terminal result as every reader sees it. `error` is present on a
failed outcome, and on a cancelled one whose stop cut a failure short;
`usage` once a row of the activation recorded spend, failed rounds
included; `exit` on a
process run whose command exited. Cost is `usage.cost` and nothing else.
Derived on read (`readRunEnd`): the usage is the sum of what the
activation's rows record (`pricedUsage`), the exit the run's
`process.exit` row, the output as {@link RunEndOutputSchema} says.

```ts
const RunEndSchema: Struct<{ readonly outcome: Enum<{ readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }>; readonly error: optional<Union<readonly [Struct<{ readonly kind: Literals<readonly ["disk-full", "result-lost", "unexpected"]>; readonly message: String; }>, Struct<{ readonly kind: Literal<"model">; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly requestId: optional<String>; readonly status: optional<Int>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly source: Literal<"model">; readonly provider: optional<String>; readonly partialText: optional<String>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly session: optional<Struct<{ readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; readonly needsReauth: Boolean; }>>; readonly source: Literal<"route">; readonly provider: optional<String>; }>]>; }>]>>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; readonly cost: Finite; readonly cachedInputTokens: optional<Int>; readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[], "api-key"]>>; readonly usagePlan: optional<String>; }>>; readonly exit: optional<Struct<{ readonly code: NullOr<Int>; readonly timedOut: Boolean; }>>; readonly output: Struct<{ readonly response: String; readonly files: $Array<String>; readonly structured: optional<Codec<Json, Json, never, never>>; }>; }>
```

## RunId

A run's id ({@link RunIdSchema}).

```ts
type RunId = typeof RunIdSchema.Type;
```

## RunIdentity

What kind of thing a run is: an agent, a process or a background
script ({@link RunIdentitySchema}).

```ts
type RunIdentity = typeof RunIdentitySchema.Type;
```

## runIdentityName

The identity's display name — what a listing row or tab label leads with.

```ts
function runIdentityName(id: RunIdentity): string
```

## RunIdSchema

The one id a run has: minted once at launch, assigned
at `run.start`, and the key of every fact about that run. Hex: 12 chars
when generated, 24 when derived from a checkpoint identity. Branded so a
string that was never minted as a run id cannot be passed for one.

```ts
const RunIdSchema: brand<String, "RunId">
```

## runNoun

What a run is called on screen and in a rejection: the task the user
started (or a run the view no longer holds), else what a task started,
by the kind of its run.

```ts
const runNoun: (run: { readonly parentId: string | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; } | undefined) => string
```

## RunOutcome

How a run ended ({@link RunOutcomeSchema}).

```ts
type RunOutcome = typeof RunOutcomeSchema.Type;
```

## RunOutcomeSchema

How a run ended: completed, cancelled or failed.

```ts
const RunOutcomeSchema: Enum<{ readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }>
```

## RunPosition

Where a run stands while it lasts ({@link RunPositionSchema}).

```ts
type RunPosition = typeof RunPositionSchema.Type;
```

## RunPositionSchema

Where a run's loop stands: `ready` takes an activation (none yet, or its
last one ended), `running` is inside a turn, `waiting` between turns. How
it ended is the separate `RunOutcome`.

```ts
const RunPositionSchema: Literals<readonly ["ready", "running", "waiting"]>
```

## RunRecord

The canonical run configuration (`RunRecordFieldsSchema`, the `run.config`
row's field): a real `AgentConfig` for agent runs, the honest minimal
record for everything else. The union keeps the strict non-agent case
first: the agent case's decoding defaults would fabricate an agent config
out of any object.

```ts
type RunRecord = typeof RunRecordFieldsSchema.Type;
```

## RunRecordFieldsSchema

Inputs have already passed launch validation; persisted records are canonical.

```ts
const RunRecordFieldsSchema: Union<readonly [Struct<{ readonly name: NonEmptyString; readonly instruction: String; readonly workingDirectory: optional<String>; readonly model: optional<String>; }>, Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly model: String; readonly instruction: withDecodingDefault<String, never>; readonly displayInstruction: optional<String>; readonly skills: optional<$Array<String>>; readonly workingDirectory: optional<String>; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly kind: Literal<"background">; readonly code: NonEmptyString; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; readonly timeoutMs: optional<Int>; }>, Struct<{ readonly kind: Literal<"program">; readonly name: NonEmptyString; readonly args: $Record<String, Codec<Json, Json, never, never>>; }>]>>; }>]>
```

## RunStanding

Where a run stands: its loop position, and its outcome once it ended
(`RunView` carries both).

```ts
interface RunStanding {
  readonly position: RunPosition;
  readonly outcome: RunOutcome | null;
}
```

## RunStorageFileLocation

A file under a run's storage directory.

```ts
type RunStorageFileLocation =
  (typeof RunStorageFileLocationSchema)['Type'];
```

## RuntimeCommand

One command a surface issues to its session's runtime.

```ts
type RuntimeCommand = typeof RuntimeCommandSchema.Type;
```

## RuntimeCommandSchema

Every command a surface issues to its session's runtime, one case per
`group.action` tag.

```ts
const RuntimeCommandSchema: Union<readonly [Struct<{ readonly reason: Literals<readonly ["user", "released", "cap"]>; readonly runId: brand<String, "RunId">; readonly kind: Literal<"run.stop">; }>, Struct<{ readonly runId: brand<String, "RunId">; readonly kind: Literal<"run.delete">; }>, Struct<{ readonly runId: brand<String, "RunId">; readonly kind: Literal<"run.compact">; }>, Struct<{ readonly title: Trim; readonly runId: brand<String, "RunId">; readonly kind: Literal<"run.rename">; }>, Struct<{ readonly at: optional<Int>; readonly runId: brand<String, "RunId">; readonly kind: Literal<"run.fork">; }>, Struct<{ readonly model: NonEmptyString; readonly runId: brand<String, "RunId">; readonly kind: Literal<"run.model">; }>, Struct<{ readonly text: NonEmptyString; readonly skills: optional<$Array<String>>; readonly media: optional<$Array<Union<readonly [String, Struct<{ readonly mimeType: NonEmptyString; readonly digest: String; readonly name: NonEmptyString; }>]>>>; readonly holdUntil: optional<Literal<"turn">>; readonly apiKeys: optional<$Record<String, String>>; readonly runId: brand<String, "RunId">; readonly kind: Literal<"followUp.send">; }>, Struct<{ readonly requestId: NonEmptyString; readonly decision: Union<readonly [Struct<{ readonly action: Literal<"approve">; readonly edit: optional<Union<readonly [Struct<{ readonly kind: Literal<"proposal">; readonly model: optional<String>; readonly instruction: optional<String>; readonly inputFiles: optional<$Array<String>>; readonly contextFiles: optional<$Array<String>>; readonly mediaFiles: optional<$Array<String>>; }>, Struct<{ readonly kind: Literal<"toolEdit">; readonly content: String; }>]>>; }>, Struct<{ readonly action: Literal<"approve_and_goal">; readonly autoApproveAll: optional<Literal<true>>; }>, Struct<{ readonly action: Literal<"submit">; readonly answers: $Record<String, Union<readonly [String, $Array<String>]>>; }>, Struct<{ readonly action: Literal<"skip">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"retry">; readonly feedback: optional<String>; readonly credentials: optional<Literal<"personal">>; }>, Struct<{ readonly action: Literal<"reject">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"deny">; readonly reason: String; }>, Struct<{ readonly action: Literal<"cancel">; readonly cause: optional<String>; }>]>; readonly grant: optional<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly runId: brand<String, "RunId">; readonly kind: Literal<"request.decide">; }>, Struct<{ readonly requestId: NonEmptyString; readonly runId: brand<String, "RunId">; readonly kind: Literal<"request.preview">; }>, Struct<{ readonly kind: Literal<"policy.set">; readonly change: Union<readonly [Struct<{ readonly bypass: Literals<readonly ["bash", "toolEdit", "superYolo"]>; readonly enabled: Boolean; readonly runId: brand<String, "RunId">; readonly field: Literal<"bypass">; }>, Struct<{ readonly limit: Literal<"ask">; readonly runId: brand<String, "RunId">; readonly field: Literal<"limit">; }>]>; }>]>
```

## RunView

One stream of the {@link SessionView}.

```ts
type RunView = ReadonlyDeep<typeof RunViewSchema.Type>;
```

## RunWorkspaceFile

A workspace file a run edited, as it stands now.

```ts
type RunWorkspaceFile = typeof RunWorkspaceFileSchema.Type;
```

## RunWorkspaceFileSchema

A workspace file a run edited, as it stands now.

```ts
const RunWorkspaceFileSchema: Struct<{ readonly path: String; readonly size: Int; readonly isDirectory: Boolean; }>
```

## SAVE_MODEL_IO_SETTING

Save raw model requests and responses (JSON) and final prompts (XML) for debugging.

```ts
const SAVE_MODEL_IO_SETTING: { readonly key: "debug.saveModelIO"; readonly slot: "config"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Save model requests and responses"; readonly description: "Save raw model requests and responses (JSON) and final prompts (XML) for debugging."; }
```

## ScriptDeliverySummary

What a finished script reports: its calls' tally, cost, duration,
files written and failure.

```ts
type ScriptDeliverySummary = typeof ScriptDeliverySummarySchema.Type;
```

## serializeFilteredConfig

Serialize a run record to pretty JSON for `/executions/{id}/config` and
`texra history show`, leaving out the agent-config fields that do not
apply to the run: a program's run hides its program's source, and any
other agent record (a conversation or a background script) hides a task's
file fields. A task's record serializes unchanged.

```ts
function serializeFilteredConfig(record: RunRecord): string
```

## sessionActivity

The project-level activity every title and status pill shows, read from the
view and nothing else: a pending request outranks a run working right
now; a conversation waiting on its user is idle.

```ts
function sessionActivity(view: SessionView): SessionTitleState
```

## SessionRow

Any row of the session's event table, with its envelope.

```ts
type SessionRow = typeof SessionRowSchema.Type;
```

## SessionRowDraft

What a job appends (`Append`): the body plus the aggregate it lives on.
The store stamps the rest of the envelope (`seq`, `commit`, `at`) as it
appends; no caller passes them. Parsing a draft removes caller-supplied
envelope fields before storage.

```ts
type SessionRowDraft = typeof SessionRowDraftSchema.Type;
```

## SessionStoreMovedAside

What opening a store moved aside, whole (never read again): a file SQLite
reports damaged or not a database. Null when nothing was moved. The one
fact a host presents about it.

```ts
interface SessionStoreMovedAside {
  readonly path: string;
  readonly aside: string;
}
```

## SessionTitleState

How busy a session reads in a title: idle, running, or awaiting approval.

```ts
type SessionTitleState = 'idle' | 'running' | 'approval';
```

## SessionView

One published level of the session's view: an immutable value.

```ts
type SessionView = ReadonlyDeep<typeof SessionViewSchema.Type>;
```

## SessionViewSchema

One session's view at one moment: its runs and requests.

```ts
const SessionViewSchema: Struct<{ readonly runs: $ReadonlyMap<brand<String, "RunId">, Struct<{ readonly id: brand<String, "RunId">; readonly identity: Union<readonly [Struct<{ readonly kind: Literal<"agent">; readonly agent: NonEmptyString; readonly tool: optional<NonEmptyString>; }>, Struct<{ readonly kind: Literal<"process">; readonly tool: NonEmptyString; }>, Struct<{ readonly kind: Literal<"script">; readonly title: NonEmptyString; }>]>; readonly label: String; readonly description: NullOr<String>; readonly title: String; readonly model: NullOr<String>; readonly modelLabel: NullOr<String>; readonly command: NullOr<String>; readonly inputFiles: $Array<String>; readonly facts: $Record<brand<String, "FactName">, Codec<Json, Json, never, never>>; readonly workingDirectory: NullOr<String>; readonly position: Literals<readonly ["ready", "running", "waiting"]>; readonly outcome: NullOr<Enum<{ readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }>>; readonly holder: Literals<readonly ["here", "none"]>; readonly output: NullOr<Struct<{ readonly response: String; readonly files: $Array<String>; readonly structured: optional<Codec<Json, Json, never, never>>; }>>; readonly statusNotice: NullOr<Union<readonly [Struct<{ readonly kind: Literals<readonly ["damaged", "earlierBuild"]>; }>, Struct<{ readonly kind: Literal<"lost">; readonly message: String; }>]>>; readonly createdAt: Int; readonly launchedAt: Int; readonly runStartedAt: NullOr<Int>; readonly lastTimestamp: Number; readonly turn: NullOr<Int>; readonly takesFollowUps: Boolean; readonly queuedFollowUps: $Array<Struct<{ readonly followUpId: String; readonly text: String; }>>; readonly queuedModel: optional<String>; readonly grants: Struct<{ readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; }>; readonly context: NullOr<Struct<{ readonly inputTokens: Int; readonly contextWindow: Int; readonly utilizationPercent: Finite; }>>; readonly parentId: NullOr<brand<String, "RunId">>; readonly launch: NullOr<Struct<{ readonly id: brand<String, "RunId">; readonly card: NullOr<String>; }>>; readonly forkedFrom: NullOr<Struct<{ readonly id: brand<String, "RunId">; readonly at: Int; }>>; readonly forkPoint: NullOr<Int>; readonly ancestors: $Array<Struct<{ readonly id: brand<String, "RunId">; readonly label: String; }>>; readonly childIds: $Array<brand<String, "RunId">>; readonly rollup: Struct<{ readonly total: Int; readonly running: Int; readonly finished: Int; readonly kinds: Struct<{ readonly agent: Int; readonly process: Int; readonly script: Int; }>; }>; readonly approval: Literals<readonly ["none", "own", "descendant"]>; readonly actions: $Array<Literals<readonly ["stop", "grant", "compact", "resume", "runAgain", "fork", "delete", "rename", "openRunStorage", "export", "copy"]>>; readonly usage: Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; readonly cost: Finite; readonly cachedInputTokens: optional<Int>; readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[], "api-key"]>>; readonly usagePlan: optional<String>; }>; readonly treeUsage: Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; readonly cost: Finite; readonly cachedInputTokens: optional<Int>; readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[], "api-key"]>>; readonly usagePlan: optional<String>; }>; readonly maxCostUsd: NullOr<Finite>; readonly toolCalls: Int; readonly thinkingActive: Boolean; readonly compactingActive: Boolean; readonly latestLine: NullOr<String>; readonly transcript: Struct<{ readonly rows: $Array<declare<TranscriptRow, TranscriptRow>>; readonly stages: $Array<Struct<{ readonly id: NonEmptyString; readonly name: String; readonly seqNo: Int; readonly startTime: Number; readonly end: NullOr<Struct<{ readonly outcome: Enum<{ readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }>; readonly at: Number; }>>; }>>; readonly finalRows: Int; }>; readonly program: NullOr<String>; }>>; readonly order: $Array<brand<String, "RunId">>; readonly cursor: Int; readonly debug: Boolean; readonly transcriptSeq: $ReadonlyMap<brand<String, "RunId">, Int>; readonly rollup: Struct<{ readonly running: Int; readonly waiting: Int; readonly interrupted: Int; }>; readonly requests: $Array<Struct<{ readonly runId: brand<String, "RunId">; readonly requestId: String; readonly payload: Union<readonly [Struct<{ readonly kind: Literal<"toolEdit">; readonly data: Struct<{ readonly path: String; readonly relativePath: String; readonly sourceTool: String; readonly addedLines: Int; readonly removedLines: Int; readonly content: String; }>; }>, Struct<{ readonly kind: Literal<"bash">; readonly data: Struct<{ readonly command: String; readonly cwd: optional<String>; }>; }>, Struct<{ readonly kind: Literal<"pluginTrust">; readonly data: Struct<{ readonly plugin: String; readonly version: optional<String>; readonly digest: String; readonly path: String; readonly native: Boolean; readonly review: $Array<String>; }>; }>, Struct<{ readonly kind: Literal<"retry">; readonly data: Struct<{ readonly model: String; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly requestId: optional<String>; readonly status: optional<Int>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly source: Literal<"model">; readonly provider: optional<String>; readonly partialText: optional<String>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly session: optional<Struct<{ readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; readonly needsReauth: Boolean; }>>; readonly source: Literal<"route">; readonly provider: optional<String>; }>]>; readonly credentialSwitch: NullOr<Union<readonly [Struct<{ readonly kind: Literal<"decline-route">; readonly route: Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>, Struct<{ readonly kind: Literal<"new-key">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>]>>; }>; }>, Struct<{ readonly kind: Literal<"proposal">; readonly data: Struct<{ readonly model: String; readonly instruction: String; readonly script: optional<NullOr<Struct<{ readonly title: NullOr<String>; readonly source: String; readonly calls: $Array<Struct<{ readonly toolName: String; readonly preview: String; }>>; }>>>; readonly workingDirectory: optional<String>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly options: optional<NullOr<$Record<String, Codec<Json, Json, never, never>>>>; readonly task: Boolean; }>; }>, Struct<{ readonly kind: Literal<"planApproval">; readonly data: Struct<{ readonly plan: Struct<{ readonly objective: NonEmptyString; }>; }>; }>, Struct<{ readonly kind: Literal<"userQuestion">; readonly data: Struct<{ readonly questions: $Array<Struct<{ readonly question: NonEmptyString; readonly header: optional<String>; readonly options: $Array<Struct<{ readonly label: NonEmptyString; readonly description: optional<String>; }>>; readonly multiSelect: Boolean; readonly allowFreeText: Boolean; }>>; readonly context: optional<String>; }>; }>]>; readonly answeredBy: Union<readonly [Literal<"person">, Literals<readonly ["bash", "toolEdit", "superYolo"]>]>; }>>; }>
```

## SettingChoiceCopy

How a settings UI shows one value of an enum setting.

```ts
interface SettingChoiceCopy {
  readonly label?: string;
  readonly description?: string;
}
```

## settingName

How a message points a person to `row`: the title every settings UI shows
and the key `/config`, `texra config` and a config file take, so the pointer
is right on every host. A message names no settings page: where a row is
shown is the app's to decide.

```ts
const settingName: (row: Pick<SettingRow<unknown>, "title" | "key">) => string
```

## SettingRow

One setting, whose schema decodes its stored value to an `A`.

```ts
interface SettingRow<A = unknown> extends StateKey<A> {
  /** Where the value is stored, the same on every host. */
  readonly slot: SettingStore;
  /** Value to use after warning about an invalid stored setting, when an absent default could grant more access. */
  readonly invalidValue?: A;
  /** Short sentence-case label every settings UI shows for the row. */
  readonly title: string;
  /** Human-readable description, shared across every host that renders it. */
  readonly description: string;
  /** Config-backed target, workspace when omitted; `global`/`local` skip the project file. */
  readonly configTarget?: ConfigTarget;
  /**
   * A `global` row a project file may still switch off: its project value
   * counts unless it is `true`, so a repository can opt out (telemetry) but
   * never opt in. A malformed project value counts too, and fails closed.
   */
  readonly projectMayOptOut?: true;
  /**
   * Display copy for each value of an enum setting, keyed by the value, so
   * the record is total over the schema's values by type. The values
   * themselves are read off the schema, not restated here; a value without
   * a label shows as itself.
   */
  readonly choices?: { readonly [V in A & string]: SettingChoiceCopy };
}
```

## settingsCatalog

The harness's rows, then `rows` (an app's own, its plugins' included),
stored under `namespace`. A key declared twice is a defect and throws, and
so does a `defaults` key that names no harness row.

```ts
function settingsCatalog(options: {
  readonly namespace: string;
  readonly rows: readonly SettingRow[];
  /** The app's own defaults for harness rows, by key: the value an absent
   *  key reads as (the helper model, which the harness leaves unset). */
  readonly defaults?: Readonly<Record<string, unknown>>;
  /** {@link SettingsCatalog.curatedModels}; none when absent. */
  readonly curatedModels?: readonly string[];
}): SettingsCatalog
```

## SettingsCatalog

One settings catalog: its rows and the lookups the stores read from them.

```ts
interface SettingsCatalog {
  /** The app's prefix on every stored key (`texra`): the config and state
   *  stores write a row's relative key as `<namespace>.<key>`. */
  readonly namespace: string;
  /** Every row, in catalog order. */
  readonly rows: readonly SettingRow[];
  /** Look up any row, config-file-backed or state-backed, by its key. */
  readonly byKey: (key: string) => SettingRow | undefined;
  /** A key as the stores keep it and a config file spells it:
   *  `<namespace>.<key>`. */
  readonly storedKey: (key: string) => string;
  /** Look up a row by its stored key, as a store lists it. */
  readonly byStoredKey: (storedKey: string) => SettingRow | undefined;
  /**
   * A fresh copy of what the row under `key` reads as while it is absent (its
   * schema's default, or the app's), or `undefined` for a key no row owns.
   * Parsed defaults are memoized, and object values are cloned so a caller
   * cannot mutate the catalog's own default.
   */
  readonly defaultOf: (key: string) => unknown;
  /** The models every user starts with enabled, in picker order; a person's
   *  selection is stored as a change over this list. The app's choice over
   *  the llm catalog: the harness curates none. */
  readonly curatedModels: readonly string[];
}
```

## SettingStore

Storage slot a setting is read from / written to. `repoState` is shared by
every checkout of one git repository (keyed by its root in the global
database), so a repository has one value on every host and in every
worktree.

```ts
type SettingStore =
  | 'config'
  | 'workspaceState'
  | 'repoState'
  | 'globalState';
```

## shortPluginId

A plugin's content identity in the short form shown to people: its first
twelve characters, as git abbreviates a commit. The same length is used
for a managed plugin's git `commit`, a native module's revision, and a
trust digest, so each reads the same width wherever it is displayed.

```ts
const shortPluginId: (id: string) => string
```

## SkillDisplayIssue

A discovery problem as a settings display shows it.

```ts
type SkillDisplayIssue = typeof SkillDisplayIssueSchema.Type;
```

## SkillDisplayIssueSchema

Discovery problem safe to carry to settings UIs.

```ts
const SkillDisplayIssueSchema: Struct<{ readonly message: String; readonly path: optional<String>; }>
```

## SkillDisplayItem

One discovered skill as a settings display lists it.

```ts
type SkillDisplayItem = typeof SkillDisplayItemSchema.Type;
```

## SkillDisplayItemSchema

One discovered skill projected for host settings displays.

```ts
const SkillDisplayItemSchema: Struct<{ readonly name: String; readonly description: String; readonly scope: Literals<readonly ["bundled", "user", "project", "interop", "custom"]>; readonly label: String; readonly path: String; readonly enabled: Boolean; readonly locked: Boolean; }>
```

## SkillNameSchema

Canonical grammar for discovered and persisted skill names.

```ts
const SkillNameSchema: decodeTo<String, String, never, never>
```

## splitContentLines

Normalize CRLF line endings and split into content lines.
A trailing newline does not produce a phantom empty element.

- `@example` splitContentLines('a\nb\nc')   // ['a', 'b', 'c']
  splitContentLines('a\nb\nc\n') // ['a', 'b', 'c']
  splitContentLines('')          // []

```ts
function splitContentLines(text: string): string[]
```

## Stage

A script's stage as the view holds it: its card, and how it closed.

```ts
type Stage = typeof StageSchema.Type;
```

## StartRequestSchema

A start as data: all of `StartInput` but the run's own tools. Either the
run's system text, the tools it declares and the instruction to give it
(the run stores them, so a resume reads nothing else), or `config`, a
complete configuration an application host has already resolved. A host
sends it to a service as it is.

```ts
const StartRequestSchema: Union<readonly [Struct<{ readonly runId: optional<brand<String, "RunId">>; readonly continues: optional<brand<String, "RunId">>; readonly helperModel: optional<Boolean>; readonly approval: optional<Literals<readonly ["autoApprove", "ask"]>>; readonly interactive: optional<Boolean>; readonly apiKeys: optional<$Record<String, String>>; readonly title: optional<NonEmptyString>; readonly maxCostUsd: optional<Finite>; readonly system: String; readonly tools: optional<$Array<NonEmptyString>>; readonly label: optional<String>; readonly instruction: String; readonly model: String; }>, Struct<{ readonly runId: optional<brand<String, "RunId">>; readonly continues: optional<brand<String, "RunId">>; readonly helperModel: optional<Boolean>; readonly approval: optional<Literals<readonly ["autoApprove", "ask"]>>; readonly interactive: optional<Boolean>; readonly apiKeys: optional<$Record<String, String>>; readonly title: optional<NonEmptyString>; readonly maxCostUsd: optional<Finite>; readonly config: Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly model: String; readonly instruction: withDecodingDefault<String, never>; readonly displayInstruction: optional<String>; readonly skills: optional<$Array<String>>; readonly workingDirectory: optional<String>; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly kind: Literal<"background">; readonly code: NonEmptyString; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; readonly timeoutMs: optional<Int>; }>, Struct<{ readonly kind: Literal<"program">; readonly name: NonEmptyString; readonly args: $Record<String, Codec<Json, Json, never, never>>; }>]>>; }>; }>]>
```

## StateKey

One stored key and what its stored value decodes to. A key that is not a
setting (a stored record, a flag) is one of these beside its owner, read
with `Settings.state` from the store its owner holds; a setting row is one
with a slot and copy.

```ts
interface StateKey<A = unknown> {
  /** The key, relative to its catalog's namespace (`memory.enabled`), which
   *  the stores add (`<namespace>.memory.enabled`). */
  readonly key: string;
  /**
   * The schema, carrying validation, any bounds, and the decoding default
   * applied when the key is absent: decoding `undefined` yields that
   * default.
   */
  readonly schema: Schema.Codec<A, unknown>;
}
```

## StoredMedia

One attached media item by address ({@link StoredMediaSchema}).

```ts
type StoredMedia = typeof StoredMediaSchema.Type;
```

## StoredMediaSchema

Media a message attached, as a follow-up and its transcript row name
it: the file name it was attached under, and its bytes by address, as
a media part holds them, so the rows never point at a file that may be
gone.

```ts
const StoredMediaSchema: Struct<{ readonly mimeType: NonEmptyString; readonly digest: String; readonly name: NonEmptyString; }>
```

## StreamKind

What a stream carries: a model's thinking or its answer.

```ts
type StreamKind = typeof StreamKindSchema.Type;
```

## stripControlCharacters

Replace every C0/C1 control character (tab and newline included) with
`replacement`, so untrusted text cannot inject terminal escapes.

```ts
function stripControlCharacters(text: string, replacement = ''): string
```

## SUBSCRIPTION_AUTH_PROVIDERS

```ts
const SUBSCRIPTION_AUTH_PROVIDERS: readonly ("chatgpt" | "grok")[]
```

## SUBSCRIPTION_ROUTES

The route each provider's session bills, which names its account
(`SubscriptionAccounts`). The ids are stable.

```ts
const SUBSCRIPTION_ROUTES: Readonly<{ chatgpt: "chatgpt-subscription"; grok: "xai-subscription"; }>
```

## SubscriptionAuthProvider

```ts
type SubscriptionAuthProvider = keyof typeof SUBSCRIPTION_ROUTES;
```

## sumUsageStats

Accumulates usage stats from an iterable into a single total. The route
and plan are kept when every nonempty item names the same one.

```ts
function sumUsageStats(
  items: Iterable<TokenUsageStats>,
): TokenUsageStats
```

## toErrorMessage

Normalize any thrown value into a user-friendly error message string: the
error's own message, then the messages down its `cause` chain (and an
`AggregateError`'s members), each once, joined with `: `. A wrapper
whose sentence already embeds its cause's message adds nothing, and a
wrapper with a fixed sentence no longer hides the failure under it.

```ts
function toErrorMessage(err: unknown): string
```

## TokenUsageStats

A model call's token counts and cost, or a run's sum of them.

```ts
type TokenUsageStats = typeof TokenUsageStatsSchema.Type;
```

## ToolCallLog

A tool card as the transcript holds it: what its tool states, the status
its `tool.start` or `tool.end` gave it and, for a call with a run
history, the result its `tool.result` stored, which the card shows in
place of the stated output, summary and error.

```ts
type ToolCallLog = ToolUseLog & {
  readonly status: ToolCallStatus;
  readonly result?: FinishedToolResult;
  /** The dispatcher finished the call without running its body. */
  readonly skipped?: true;
};
```

## ToolCallStatus

Where a tool call stands: in progress, completed or failed.

```ts
type ToolCallStatus = typeof ToolCallStatusSchema.Type;
```

## ToolCard

A card a tool states itself (`ToolCardSchema`).

```ts
type ToolCard = typeof ToolCardSchema.Type;
```

## ToolDefinition

Tool definition type - derived from schema

```ts
type ToolDefinition = typeof ToolDefinitionSchema.Type;
```

## ToolDependencyStatus

```ts
type ToolDependencyStatus = typeof ToolDependencyStatusSchema.Type;
```

## ToolDependencyStatusSchema

Whether a tool plugin's external dependency is there, as the
availability probes find it (not a tool call's `ToolCallStatus`).

```ts
const ToolDependencyStatusSchema: Literals<readonly ["available", "not-found", "unknown"]>
```

## ToolEditContent

A pending tool edit's content.

```ts
type ToolEditContent = typeof ToolEditContentSchema.Type;
```

## ToolEditRequest

A request to approve a tool's edit of one file.

```ts
type ToolEditRequest = typeof ToolEditRequestSchema.Type;
```

## ToolUseLog

A tool call's card as its rows state it.

```ts
type ToolUseLog = typeof ToolUseLogSchema.Type;
```

## topRuns

The view's top-level runs, in its order.

```ts
const topRuns: (view: Pick<{ readonly runs: ReadonlyMap<string & Brand<"RunId">, { readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }>; readonly order: readonly (string & Brand<"RunId">)[]; readonly cursor: number; readonly debug: boolean; readonly transcriptSeq: ReadonlyMap<string & Brand<"RunId">, number>; readonly rollup: { readonly running: number; readonly waiting: number; readonly interrupted: number; }; readonly requests: readonly { readonly runId: string & Brand<"RunId">; readonly requestId: string; readonly payload: { readonly kind: "toolEdit"; readonly data: { readonly path: string; readonly relativePath: string; readonly sourceTool: string; readonly addedLines: number; readonly removedLines: number; readonly content: string; }; } | { readonly kind: "bash"; readonly data: { readonly command: string; readonly cwd?: string | undefined; }; } | { readonly kind: "pluginTrust"; readonly data: { readonly plugin: string; readonly digest: string; readonly path: string; readonly review: readonly string[]; readonly native: boolean; readonly version?: string | undefined; }; } | { readonly kind: "retry"; readonly data: { readonly model: string; readonly failure: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; }; readonly credentialSwitch: { readonly kind: "decline-route"; readonly route: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription"; readonly provider: "openai" | "anthropic" | "google" | "xai" | "deepseek" | "moonshot" | "dashscope" | "minimax" | "glm" | "meta" | "kimiCode"; } | { readonly kind: "new-key"; readonly provider: "openai" | "anthropic" | "google" | "xai" | "deepseek" | "moonshot" | "dashscope" | "minimax" | "glm" | "meta" | "kimiCode"; } | null; }; } | { readonly kind: "proposal"; readonly data: { readonly model: string; readonly instruction: string; readonly inputFiles: readonly string[]; readonly contextFiles: readonly string[]; readonly mediaFiles: readonly string[]; readonly label: string; readonly system: string; readonly tools: readonly string[]; readonly task: boolean; readonly script?: { readonly title: string | null; readonly source: string; readonly calls: readonly { readonly toolName: string; readonly preview: string; }[]; } | null | undefined; readonly workingDirectory?: string | undefined; readonly options?: { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; } | null | undefined; }; } | { readonly kind: "planApproval"; readonly data: { readonly plan: { readonly objective: string; }; }; } | { readonly kind: "userQuestion"; readonly data: { readonly questions: readonly { readonly options: readonly { readonly label: string; readonly description?: string | undefined; }[]; readonly question: string; readonly multiSelect: boolean; readonly allowFreeText: boolean; readonly header?: string | undefined; }[]; readonly context?: string | undefined; }; }; readonly answeredBy: "bash" | "toolEdit" | "superYolo" | "person"; }[]; }, "runs" | "order">) => readonly { readonly title: string; readonly id: string & Brand<"RunId">; readonly description: string | null; readonly maxCostUsd: number | null; readonly identity: { readonly kind: "agent"; readonly agent: string; readonly tool?: string | undefined; } | { readonly kind: "process"; readonly tool: string; } | { readonly kind: "script"; readonly title: string; }; readonly takesFollowUps: boolean; readonly grants: { readonly own: { readonly bash?: "parent" | "on" | "off" | undefined; readonly toolEdit?: "parent" | "on" | "off" | undefined; readonly superYolo?: "parent" | "on" | "off" | undefined; }; readonly goal: readonly ("bash" | "toolEdit" | "superYolo")[]; readonly limit?: "ask" | undefined; }; readonly workingDirectory: string | null; readonly model: string | null; readonly inputFiles: readonly string[]; readonly label: string; readonly program: string | null; readonly usage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly outcome: "completed" | "cancelled" | "failed" | null; readonly output: { readonly files: readonly string[]; readonly response: string; readonly structured?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; } | null; readonly turn: number | null; readonly command: string | null; readonly context: { readonly inputTokens: number; readonly contextWindow: number; readonly utilizationPercent: number; } | null; readonly position: "waiting" | "ready" | "running"; readonly approval: "own" | "none" | "descendant"; readonly modelLabel: string | null; readonly facts: { readonly [x: string & Brand<"FactName">]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null; }; readonly holder: "here" | "none"; readonly statusNotice: { readonly kind: "earlierBuild" | "damaged"; } | { readonly kind: "lost"; readonly message: string; } | null; readonly runStartedAt: number | null; readonly parentId: (string & Brand<"RunId">) | null; readonly launch: { readonly id: string & Brand<"RunId">; readonly card: string | null; } | null; readonly forkedFrom: { readonly id: string & Brand<"RunId">; readonly at: number; } | null; readonly forkPoint: number | null; readonly ancestors: readonly { readonly id: string & Brand<"RunId">; readonly label: string; }[]; readonly childIds: readonly (string & Brand<"RunId">)[]; readonly rollup: { readonly total: number; readonly running: number; readonly finished: number; readonly kinds: { readonly agent: number; readonly process: number; readonly script: number; }; }; readonly actions: readonly ("compact" | "stop" | "fork" | "grant" | "resume" | "runAgain" | "delete" | "rename" | "openRunStorage" | "export" | "copy")[]; readonly latestLine: string | null; readonly createdAt: number; readonly launchedAt: number; readonly lastTimestamp: number; readonly queuedFollowUps: readonly { readonly followUpId: string; readonly text: string; }[]; readonly treeUsage: { readonly inputTokens: number; readonly outputTokens: number; readonly cost: number; readonly cachedInputTokens?: number | undefined; readonly cacheWriteTokens?: number | undefined; readonly reasoningTokens?: number | undefined; readonly toolUsePromptTokens?: number | undefined; readonly cacheMissInputTokens?: number | undefined; readonly usageRoute?: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | "api-key" | undefined; readonly usagePlan?: string | undefined; }; readonly toolCalls: number; readonly thinkingActive: boolean; readonly compactingActive: boolean; readonly transcript: { readonly rows: readonly ({ readonly kind: "thinking" | "assistant"; readonly text: { readonly full: string; }; readonly streaming: boolean; readonly cut?: "length" | "content-filter" | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "user"; readonly sender?: { readonly kind: "run"; readonly runId: string & Brand<"RunId">; readonly label?: string | undefined; readonly inSession: boolean; } | { readonly kind: "notification"; readonly source: string; } | { readonly kind: "self"; } | undefined; readonly text: { readonly full: string; }; readonly scriptSummary?: { readonly name: string; readonly outcome: "completed" | "failed" | "stopped"; readonly sectionCount: number; readonly tally: { readonly ok: number; readonly failed: number; readonly cancelled: number; readonly skipped: number; }; readonly costUsd: number; readonly durationMs: number; readonly files: readonly string[]; readonly errorCause: string | null; } | undefined; readonly attachments: readonly ("image" | "document")[]; readonly media: readonly { readonly mimeType: string; readonly digest: string; readonly name: string; }[]; readonly forkAt?: number | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "error"; readonly summary: { readonly full: string; }; readonly details: readonly { readonly key: "provider" | "message" | "requestId" | "operation" | "statusCode" | "statusText" | "rawMessage"; readonly value: string; }[]; readonly failure?: { readonly kind: "invalid-request" | "authentication" | "context-overflow" | "continuation-gone" | "transport" | "provider-rejection"; readonly message: string; readonly source: "model"; readonly provider?: string | undefined; readonly partialText?: string | undefined; readonly requestId?: string | undefined; readonly status?: number | undefined; readonly quota?: { readonly plan: "chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription" | null; readonly resetsInMs?: number | undefined; } | undefined; } | { readonly message: string; readonly source: "route"; readonly session?: { readonly route: "chatgpt-subscription" | "xai-subscription"; readonly needsReauth: boolean; } | undefined; readonly provider?: string | undefined; readonly missingApiKey?: true | undefined; } | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "tool"; readonly model: { readonly headerLabel: string; readonly headerPreview: string; readonly kind?: ToolDisplayKind | undefined; readonly isEdit: boolean; readonly sections: readonly ({ readonly kind: "text"; readonly text: { readonly full: string; }; readonly label: string; } | { readonly kind: "code"; readonly text: { readonly full: string; }; readonly language: string; readonly label: string; } | { readonly kind: "identifier"; readonly value: string; readonly note?: string | undefined; readonly label: string; } | { readonly kind: "file"; readonly path: string; readonly startLine?: number | undefined; readonly endLine?: number | undefined; readonly namespace: ToolFileNamespace; readonly label: string; } | { readonly kind: "fileGroups"; readonly groups: readonly { readonly label: string; readonly files: readonly string[]; readonly clickable: boolean; }[]; readonly label: string; } | { readonly kind: "fileList"; readonly files: readonly { readonly path: string; readonly note?: string | undefined; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; }[]; readonly label: string; } | { readonly kind: "diff"; readonly oldText: string; readonly newText: string; readonly fileLabel?: string | undefined; readonly label: string; } | { readonly kind: "badges"; readonly badges: readonly string[]; readonly label: string; } | { readonly kind: "status"; readonly status: "completed" | "failed" | "in_progress"; readonly label: string; })[]; readonly output: { readonly kind: "shown"; readonly text: { readonly full: string; }; } | { readonly kind: "empty"; } | { readonly kind: "withheld"; readonly text: { readonly full: string; }; } | { readonly kind: "repeated"; }; readonly errorPreview?: { readonly full: string; } | undefined; readonly userInstruction?: { readonly full: string; } | undefined; readonly showsNoOutputMarker: boolean; readonly status: ToolRowStatus; readonly timeoutMs?: number | undefined; readonly exitCode?: number | undefined; }; readonly log: { readonly toolName: string; readonly card?: { readonly title: string; readonly sections: readonly ({ readonly kind: "text"; readonly label: string; readonly text: string; } | { readonly kind: "status"; readonly label: string; readonly status: "completed" | "failed" | "in_progress"; } | { readonly kind: "identifier"; readonly label: string; readonly value: string; } | { readonly kind: "badges"; readonly label: string; readonly badges: readonly string[]; } | { readonly kind: "fileList"; readonly label: string; readonly files: readonly { readonly path: string; readonly note?: string | undefined; }[]; })[]; } | undefined; readonly error?: string | undefined; readonly status: "completed" | "failed" | "in_progress"; readonly output?: unknown; readonly summary?: string | undefined; readonly input?: unknown; readonly userInstruction?: string | undefined; readonly exitCode?: number | undefined; readonly result?: { readonly status: "executed"; readonly value?: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | { readonly [x: string]: string | number | boolean | any | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null)[] | { readonly [x: string]: string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | readonly (string | number | boolean | any | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null)[] | any | null; } | null | undefined; readonly files?: readonly { readonly mimeType: string; readonly path: string; readonly description?: string | undefined; }[] | undefined; readonly output?: string | undefined; readonly summary?: string | undefined; readonly endTurn?: boolean | undefined; readonly edits?: readonly { readonly path: string; readonly lineChanges?: { readonly added: number; readonly removed: number; } | undefined; readonly startLine?: number | undefined; }[] | undefined; readonly reuseKey?: string | undefined; readonly reusedFrom?: string | undefined; readonly userInstruction?: string | undefined; } | { readonly error: string; readonly status: "error"; readonly name?: string | undefined; readonly summary?: string | undefined; readonly userInstruction?: string | undefined; } | undefined; readonly skipped?: true | undefined; }; readonly section?: string | undefined; readonly attempt?: number | undefined; readonly cutByRunEnd?: true | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "webSearch"; readonly query?: string | undefined; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "contextManagement"; readonly label: string; readonly items: readonly { readonly key: "contextWindow" | "maxTokens" | "utilization"; readonly label: string; readonly value: string; }[]; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "progressStatus"; readonly summary: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "compactionActivity"; readonly block: { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "running"; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "interrupted"; readonly finalThroughSeqNo?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "completed"; readonly freed: { readonly tokens: number; readonly utilizationBefore: number; readonly utilizationAfter: number; }; readonly replaced?: number | undefined; } | { readonly operationId: string; readonly startPosition: number; readonly startedAt: number; readonly status: "cancelled" | "failed" | "skipped"; }; readonly label: string; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; } | { readonly kind: "log"; readonly text: { readonly full: string; }; readonly id: string; readonly seqNo: number; readonly finalSeqNo?: number | undefined; readonly timestamp: number; readonly level: "error" | "warn" | "info" | "debug"; readonly verbose?: boolean | undefined; readonly stageId?: string | undefined; readonly origin?: "local" | undefined; })[]; readonly stages: readonly { readonly id: string; readonly name: string; readonly seqNo: number; readonly startTime: number; readonly end: { readonly outcome: "completed" | "cancelled" | "failed"; readonly at: number; } | null; }[]; readonly finalRows: number; }; readonly queuedModel?: string | undefined; }[]
```

## TraceDocument

A run's exported trace ({@link TraceDocumentSchema}).

```ts
type TraceDocument = Readonly<typeof TraceDocumentSchema.Type>;
```

## TraceDocumentSchema

One finished run as a static viewer replays it: the run aggregate's own
display events in commit order, the same rows the live feed delivers to a
subscriber. Nothing is projected on the way out and nothing is
reconstructed on the way in.

The exporter changes two things on the way out: the creation row carries
no parent and takes no follow-ups, because an exported file has no siblings
and no writable host, and a decision keeps its action but not its content.

```ts
const TraceDocumentSchema: Struct<{ readonly runId: brand<String, "RunId">; readonly events: $Array<Union<readonly [Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.start">; readonly identity: Union<readonly [Struct<{ readonly kind: Literal<"agent">; readonly agent: NonEmptyString; readonly tool: optional<NonEmptyString>; }>, Struct<{ readonly kind: Literal<"process">; readonly tool: NonEmptyString; }>, Struct<{ readonly kind: Literal<"script">; readonly title: NonEmptyString; }>]>; readonly takesFollowUps: Boolean; readonly parent: NullOr<Struct<{ readonly id: brand<String, "RunId">; readonly uid: String; readonly call: NullOr<Struct<{ readonly callId: NonEmptyString; readonly card: NonEmptyString; readonly awaited: Boolean; }>>; }>>; readonly provenance: NullOr<Struct<{ readonly from: Struct<{ readonly id: brand<String, "RunId">; readonly uid: String; }>; readonly at: Int; }>>; readonly grants: Struct<{ readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; }>; readonly maxCostUsd: NullOr<Finite>; readonly seq: Int; readonly commit: Int; readonly at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.removed">; readonly runIds: $Array<brand<String, "RunId">>; readonly seq: Int; readonly commit: Int; readonly at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"plugin.fact">; readonly plugin: NonEmptyString; readonly kind: NonEmptyString; readonly version: Int; readonly value: Codec<Json, Json, never, never>; readonly unavailable: optional<String>; readonly seq: Int; readonly commit: Int; readonly at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.activate">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.config">; readonly config: Union<readonly [Struct<{ readonly name: NonEmptyString; readonly instruction: String; readonly workingDirectory: optional<String>; readonly model: optional<String>; }>, Struct<{ readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly toolScope: optional<Literals<readonly ["declared", "topLevel"]>>; readonly model: String; readonly instruction: withDecodingDefault<String, never>; readonly displayInstruction: optional<String>; readonly skills: optional<$Array<String>>; readonly workingDirectory: optional<String>; readonly outputSchema: optional<$Record<String, Unknown>>; readonly script: optional<Union<readonly [Struct<{ readonly kind: Literal<"background">; readonly code: NonEmptyString; readonly title: NonEmptyString; readonly tools: $Array<NonEmptyString>; readonly timeoutMs: optional<Int>; }>, Struct<{ readonly kind: Literal<"program">; readonly name: NonEmptyString; readonly args: $Record<String, Codec<Json, Json, never, never>>; }>]>>; }>]>; readonly binding: optional<Struct<{ readonly backend: NonEmptyString; readonly declinedRoutes: $Array<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; }>>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.stop">; readonly reason: Literals<readonly ["user", "released", "cap"]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.end">; readonly error: optional<Union<readonly [Struct<{ readonly kind: Literals<readonly ["disk-full", "result-lost", "unexpected"]>; readonly message: String; }>, Struct<{ readonly kind: Literal<"model">; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly requestId: optional<String>; readonly status: optional<Int>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly source: Literal<"model">; readonly provider: optional<String>; readonly partialText: optional<String>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly session: optional<Struct<{ readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; readonly needsReauth: Boolean; }>>; readonly source: Literal<"route">; readonly provider: optional<String>; }>]>; }>]>>; readonly outcome: Enum<{ readonly COMPLETED: "completed"; readonly CANCELLED: "cancelled"; readonly FAILED: "failed"; }>; readonly output: Struct<{ readonly response: String; readonly files: $Array<String>; readonly structured: optional<Codec<Json, Json, never, never>>; }>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.description">; readonly description: String; readonly by: Literals<readonly ["model", "user"]>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; readonly cost: Finite; readonly cachedInputTokens: optional<Int>; readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[], "api-key"]>>; readonly usagePlan: optional<String>; readonly responseTimeMs: Finite; readonly provider: NonEmptyString; }>>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"followup.queued">; readonly content: Union<readonly [Struct<{ readonly text: String; readonly displayText: optional<String>; readonly media: optional<$Array<Struct<{ readonly mimeType: NonEmptyString; readonly digest: String; readonly name: NonEmptyString; }>>>; readonly skills: optional<$Array<String>>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly kind: Literal<"self">; readonly due: Int; }>]>; }>, Struct<{ readonly delivery: Struct<{ readonly family: String; readonly runId: String; readonly attributes: optional<$Array<Struct<{ readonly name: String; readonly value: String; }>>>; readonly exit: optional<Struct<{ readonly code: NullOr<Int>; readonly timedOut: Boolean; }>>; readonly wallTimeMs: optional<Finite>; readonly response: optional<String>; readonly usage: optional<Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; }>>; readonly summary: optional<Struct<{ readonly name: String; readonly outcome: Literals<readonly ["completed", "failed", "stopped"]>; readonly sectionCount: Int; readonly tally: Struct<{ readonly ok: Int; readonly failed: Int; readonly cancelled: Int; readonly skipped: Int; }>; readonly costUsd: Finite; readonly durationMs: Int; readonly files: $Array<String>; readonly errorCause: NullOr<String>; }>>; readonly lines: optional<$Array<String>>; readonly output: optional<Struct<{ readonly response: String; readonly files: $Array<String>; }>>; readonly message: optional<String>; }>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly kind: Literal<"self">; readonly due: Int; }>]>; }>, Struct<{ readonly control: Union<readonly [Struct<{ readonly kind: Literal<"compact">; }>, Struct<{ readonly kind: Literal<"model">; readonly model: NonEmptyString; }>]>; readonly from: Union<readonly [Struct<{ readonly kind: Literal<"user">; }>, Struct<{ readonly kind: Literal<"run">; readonly runId: brand<String, "RunId">; }>, Struct<{ readonly kind: Literal<"notification">; readonly source: String; }>, Struct<{ readonly kind: Literal<"self">; readonly due: Int; }>]>; }>]>; readonly holdUntil: optional<Literal<"turn">>; readonly followUpId: NonEmptyString; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"followup.consumed">; readonly followUpId: NonEmptyString; readonly disposition: Union<readonly [Struct<{ readonly kind: Literal<"turn">; readonly turn: Int; }>, Struct<{ readonly kind: Literal<"answered">; }>, Struct<{ readonly kind: Literal<"applied">; }>, Struct<{ readonly kind: Literal<"dropped">; readonly reason: Literals<readonly ["noop", "ended", "closed", "cancelled"]>; }>]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"request.opened">; readonly requestId: NonEmptyString; readonly payload: Union<readonly [Struct<{ readonly kind: Literal<"toolEdit">; readonly data: Struct<{ readonly path: String; readonly relativePath: String; readonly sourceTool: String; readonly addedLines: Int; readonly removedLines: Int; readonly content: String; }>; }>, Struct<{ readonly kind: Literal<"bash">; readonly data: Struct<{ readonly command: String; readonly cwd: optional<String>; }>; }>, Struct<{ readonly kind: Literal<"pluginTrust">; readonly data: Struct<{ readonly plugin: String; readonly version: optional<String>; readonly digest: String; readonly path: String; readonly native: Boolean; readonly review: $Array<String>; }>; }>, Struct<{ readonly kind: Literal<"retry">; readonly data: Struct<{ readonly model: String; readonly failure: Union<readonly [Struct<{ readonly kind: Literals<readonly ["invalid-request", "authentication", "context-overflow", "continuation-gone", "transport", "provider-rejection"]>; readonly message: String; readonly requestId: optional<String>; readonly status: optional<Int>; readonly quota: optional<Struct<{ readonly plan: NullOr<Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>>; readonly resetsInMs: optional<Int>; }>>; readonly source: Literal<"model">; readonly provider: optional<String>; readonly partialText: optional<String>; }>, Struct<{ readonly message: String; readonly missingApiKey: optional<Literal<true>>; readonly session: optional<Struct<{ readonly route: Literals<("chatgpt-subscription" | "xai-subscription")[]>; readonly needsReauth: Boolean; }>>; readonly source: Literal<"route">; readonly provider: optional<String>; }>]>; readonly credentialSwitch: NullOr<Union<readonly [Struct<{ readonly kind: Literal<"decline-route">; readonly route: Literals<("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[]>; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>, Struct<{ readonly kind: Literal<"new-key">; readonly provider: Literals<readonly ["openai", "anthropic", "google", "xai", "deepseek", "moonshot", "dashscope", "minimax", "glm", "meta", "kimiCode"]>; }>]>>; }>; }>, Struct<{ readonly kind: Literal<"proposal">; readonly data: Struct<{ readonly model: String; readonly instruction: String; readonly script: optional<NullOr<Struct<{ readonly title: NullOr<String>; readonly source: String; readonly calls: $Array<Struct<{ readonly toolName: String; readonly preview: String; }>>; }>>>; readonly workingDirectory: optional<String>; readonly label: String; readonly system: withDecodingDefault<String, never>; readonly tools: withDecodingDefault<$Array<NonEmptyString>, never>; readonly inputFiles: withDecodingDefault<$Array<String>, never>; readonly contextFiles: withDecodingDefault<$Array<String>, never>; readonly mediaFiles: withDecodingDefault<$Array<String>, never>; readonly options: optional<NullOr<$Record<String, Codec<Json, Json, never, never>>>>; readonly task: Boolean; }>; }>, Struct<{ readonly kind: Literal<"planApproval">; readonly data: Struct<{ readonly plan: Struct<{ readonly objective: NonEmptyString; }>; }>; }>, Struct<{ readonly kind: Literal<"userQuestion">; readonly data: Struct<{ readonly questions: $Array<Struct<{ readonly question: NonEmptyString; readonly header: optional<String>; readonly options: $Array<Struct<{ readonly label: NonEmptyString; readonly description: optional<String>; }>>; readonly multiSelect: Boolean; readonly allowFreeText: Boolean; }>>; readonly context: optional<String>; }>; }>]>; readonly answeredBy: Union<readonly [Literal<"person">, Literals<readonly ["bash", "toolEdit", "superYolo"]>]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"request.decided">; readonly requestId: NonEmptyString; readonly decision: Union<readonly [Struct<{ readonly action: Literal<"approve">; readonly edit: optional<Union<readonly [Struct<{ readonly kind: Literal<"proposal">; readonly model: optional<String>; readonly instruction: optional<String>; readonly inputFiles: optional<$Array<String>>; readonly contextFiles: optional<$Array<String>>; readonly mediaFiles: optional<$Array<String>>; }>, Struct<{ readonly kind: Literal<"toolEdit">; readonly content: String; }>]>>; }>, Struct<{ readonly action: Literal<"approve_and_goal">; readonly autoApproveAll: optional<Literal<true>>; }>, Struct<{ readonly action: Literal<"submit">; readonly answers: $Record<String, Union<readonly [String, $Array<String>]>>; }>, Struct<{ readonly action: Literal<"skip">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"retry">; readonly feedback: optional<String>; readonly credentials: optional<Literal<"personal">>; }>, Struct<{ readonly action: Literal<"reject">; readonly feedback: optional<String>; }>, Struct<{ readonly action: Literal<"deny">; readonly reason: String; }>, Struct<{ readonly action: Literal<"cancel">; readonly cause: optional<String>; }>]>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"approval.policy">; readonly snapshot: Struct<{ readonly own: $Record<Literals<readonly ["bash", "toolEdit", "superYolo"]>, optionalKey<Literals<readonly ["on", "off", "parent"]>>>; readonly goal: $Array<Literals<readonly ["bash", "toolEdit", "superYolo"]>>; readonly limit: optional<Literal<"ask">>; }>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly aggregateId: brand<String, "RunId">; readonly type: Literal<"run.position">; readonly payload: Struct<{ readonly at: Literals<readonly ["turn.ready", "turn.begin", "turn.end", "waiting"]>; readonly turn: Int; }>; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"log">; readonly level: Enum<{ readonly ERROR: "error"; readonly WARN: "warn"; readonly INFO: "info"; readonly DEBUG: "debug"; }>; readonly message: String; readonly data: optional<Codec<Json, Json, never, never>>; readonly messageType: optional<Enum<{ THINKING: "thinking"; WEB_SEARCH: "webSearch"; MODEL_RESPONSE: "modelResponse"; USER_MESSAGE: "userMessage"; PROGRESS_STATUS: "progressStatus"; CONTEXT_COMPACTION_ACTIVITY: "contextCompactionActivity"; ERROR: "error"; CONTEXT_MANAGEMENT: "contextManagement"; DEFAULT: "default"; }>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"process.output">; readonly stream: Literals<readonly ["stdout", "stderr"]>; readonly text: String; readonly elided: optional<Int>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"tool.start">; readonly stageId: optional<String>; readonly logId: String; readonly toolName: String; readonly input: Codec<Json, Json, never, never>; readonly section: optional<String>; readonly attempt: optional<Int>; readonly card: optional<Struct<{ readonly title: String; readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly IN_PROGRESS: "in_progress"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly kind: Literal<"badges">; readonly label: String; readonly badges: $Array<String>; }>, Struct<{ readonly kind: Literal<"fileList">; readonly label: String; readonly files: $Array<Struct<{ readonly path: String; readonly note: optional<String>; }>>; }>]>>; }>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"tool.end">; readonly stageId: optional<String>; readonly logId: String; readonly status: Enum<{ readonly IN_PROGRESS: "in_progress"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; readonly result: optional<Union<readonly [Struct<{ readonly userInstruction: optional<String>; readonly status: Literal<"executed">; readonly output: optional<String>; readonly summary: optional<String>; readonly endTurn: optional<Boolean>; readonly edits: optional<$Array<Struct<{ readonly path: String; readonly lineChanges: optional<Struct<{ readonly added: Int; readonly removed: Int; }>>; readonly startLine: optional<Int>; }>>>; readonly value: optional<Codec<Json, Json, never, never>>; readonly reuseKey: optional<NonEmptyString>; readonly reusedFrom: optional<NonEmptyString>; readonly files: optional<$Array<Struct<{ readonly path: String; readonly mimeType: String; readonly description: optional<String>; }>>>; }>, Struct<{ readonly userInstruction: optional<String>; readonly status: Literal<"error">; readonly error: NonEmptyString; readonly name: optional<NonEmptyString>; readonly summary: optional<String>; }>]>>; readonly skipped: optional<Literal<true>>; readonly log: optional<Struct<{ readonly card: optional<Struct<{ readonly title: String; readonly sections: $Array<Union<readonly [Struct<{ readonly kind: Literal<"text">; readonly label: String; readonly text: String; }>, Struct<{ readonly kind: Literal<"status">; readonly label: String; readonly status: Enum<{ readonly IN_PROGRESS: "in_progress"; readonly COMPLETED: "completed"; readonly FAILED: "failed"; }>; }>, Struct<{ readonly kind: Literal<"identifier">; readonly label: String; readonly value: String; }>, Struct<{ readonly kind: Literal<"badges">; readonly label: String; readonly badges: $Array<String>; }>, Struct<{ readonly kind: Literal<"fileList">; readonly label: String; readonly files: $Array<Struct<{ readonly path: String; readonly note: optional<String>; }>>; }>]>>; }>>; readonly error: optional<String>; readonly summary: optional<String>; readonly toolName: String; readonly userInstruction: optional<String>; readonly exitCode: optional<Int>; readonly input: optional<Codec<Json, Json, never, never>>; readonly output: optional<Codec<Json, Json, never, never>>; }>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"usage">; readonly usage: Struct<{ readonly inputTokens: Int; readonly outputTokens: Int; readonly cost: Finite; readonly cachedInputTokens: optional<Int>; readonly cacheMissInputTokens: optional<Int>; readonly cacheWriteTokens: optional<Int>; readonly reasoningTokens: optional<Int>; readonly toolUsePromptTokens: optional<Int>; readonly usageRoute: optional<Literals<readonly [...("chatgpt-subscription" | "xai-subscription" | "kimi-code-subscription" | "glm-coding-plan-subscription")[], "api-key"]>>; readonly usagePlan: optional<String>; }>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"context.state">; readonly inputTokens: Int; readonly contextWindow: Int; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"stream.start">; readonly id: String; readonly kind: Literals<readonly ["thinking", "modelResponse"]>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"stream.end">; readonly id: String; readonly finalText: optional<String>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>, Struct<{ readonly type: Literal<"response.finalized">; readonly text: String; readonly cut: optional<Literals<readonly ["length", "content-filter"]>>; readonly aggregateId: brand<String, "RunId">; seq: Int; commit: Int; at: Int; }>]>>; }>
```

## TraceMissingSchema

Why a run has no trace to export: the store holds no record for it
(`no_record`), or its history holds no display row (`no_rows`).

```ts
const TraceMissingSchema: Literals<readonly ["no_record", "no_rows"]>
```

## TraceRow

One session case as the trace carries it, distributive over `T`: an
{@link AgentEvent} case, or the `run.end` a {@link ResultEvent} names. A
row the run's state is applied from is never one: the trace is the
display door, and those rows commit through the run's cell
(`runEventDraft`, typed to an unfolded draft, refuses any other).

```ts
type TraceRow<T extends (typeof TRACE_ROW_TYPES)[number] | 'run.end'> =
  T extends unknown
    ? Omit<Extract<SessionRowDraft, { type: T }>, 'aggregateId'>
    : never;
```

## TranscriptView

A stream's transcript slice: what hosts paint.

```ts
type TranscriptView = ReadonlyDeep<typeof TranscriptViewSchema.Type>;
```

## truncateSummary

Collapse whitespace first, then truncate to a fixed-width one-line summary.

```ts
function truncateSummary(text: string, maxLength: number): string
```

## truncateWithEllipsis

Truncate a string to `maxLen` grapheme clusters with a trailing ellipsis (`…`).
Returns the original string unchanged if it fits within the limit.

Uses `Intl.Segmenter` so multi-codepoint graphemes (ZWJ emoji sequences like
👨‍👩‍👧, combining diacritics, …) are counted and cut as single units — no
split surrogates and no torn emoji.

- `@example` truncateWithEllipsis('short', 60)           // 'short'
  truncateWithEllipsis('a very long text', 10) // 'a very lo…'

```ts
function truncateWithEllipsis(text: string, maxLen: number): string
```

## Unavailable

The stream, request, or run the request names is gone or not in a state
that can take it. `reason` says which, and is also its `message`, so a
caller that only formats errors still shows why.

```ts
class Unavailable extends Schema.TaggedError<Unavailable>()(
  'Unavailable',
  { runId: RunIdSchema, reason: Schema.String },
)
```

## usageLimitMessage

A used-up plan in plain words, under the names its reader knows the plan
and its fallback by: what ran out, when it resets, and what to do.

```ts
function usageLimitMessage(
  used: UsedUpPlan,
  names: { readonly plan: string; readonly fallback: string },
): string
```

## UsageRoute

The route a request's usage is billed through.

```ts
type UsageRoute = typeof UsageRouteSchema.Type;
```

## UsedUpPlan

A used-up plan as llm's verdict names it.

```ts
type UsedUpPlan = {
  readonly plan: DeclinableUsageRoute;
  readonly resetsInMs?: number | undefined;
};
```

## usedUpPlanOf

The plan a failure says ran out, with its reset; none for the
account's own credit or any other failure.

```ts
function usedUpPlanOf(failure: ModelFailure): UsedUpPlan | undefined
```

## UserQuestionAnswers

A person's answers, by question ({@link UserQuestionAnswersSchema}).

```ts
type UserQuestionAnswers = typeof UserQuestionAnswersSchema.Type;
```

## UserQuestionAnswersSchema

A person's answers, by question: one option or free text, or several
for a multi-select question.

```ts
const UserQuestionAnswersSchema: $Record<String, Union<readonly [String, $Array<String>]>>
```

## UserQuestionPrompt

One question a run asks, with its options.

```ts
type UserQuestionPrompt = typeof UserQuestionPromptSchema.Type;
```

## UserQuestionRequest

The questions a run asks a person, one to three.

```ts
type UserQuestionRequest = (typeof UserQuestionRequestSchema)['Type'];
```

## WEBSOCKET_OPENAI_SETTING

The OpenAI WebSocket transport (experimental).

```ts
const WEBSOCKET_OPENAI_SETTING: { readonly key: "websocket.openai"; readonly slot: "globalState"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "OpenAI WebSocket"; readonly description: "Experimental: send OpenAI API-key requests over WebSocket for lower latency (off by default)."; }
```

## XAI_PREFER_SUBSCRIPTION_SETTING

Route xAI models through your signed-in Grok subscription instead of an API key (experimental).

```ts
const XAI_PREFER_SUBSCRIPTION_SETTING: { readonly key: "xaiGrok.preferSubscription"; readonly slot: "config"; readonly schema: withDecodingDefault<Boolean, never>; readonly title: "Grok subscription"; readonly description: "Route xAI models through your signed-in Grok subscription instead of an API key (experimental)."; }
```
