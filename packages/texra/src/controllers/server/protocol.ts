/**
 * The TeXRA service protocol: one `RpcGroup`, served over the per-user
 * socket by `texra service run`. It names no transport, so the same handlers
 * also serve an in-memory client (`RpcTest.makeClient`) for a host that
 * embeds the engine. Every window is a client of it; the service owns
 * every task it starts.
 *
 * The procedures use the runtime's schemas. A client receives the error
 * class its handler failed with.
 *
 * - `service.hello`: the handshake; a client compares `protocol` (the
 *   digest of the procedure shapes and project store format,
 *   {@link protocolDigest})
 *   with its own.
 * - `service.stop`: stop now (`drain: false`), or stop taking new work and
 *   exit once the running tasks end (`drain: true`, the upgrade path).
 * - `tasks.list`: recent tasks across projects, or tasks matching an id prefix.
 * - `task.watch`: a project's listing and transcripts in groups of inputs.
 * - `task.request`: one `RuntimeCommand` (send, approve, stop, fork, a
 *   model switch, a pending tool edit's preview, …).
 * - `task.start` / `task.resume`: launch or continue a task in the service,
 *   answered with the run and the activation the window's handle is for;
 *   `task.result`: that activation's stored end (`Run.result`).
 * - `session.listRuns` / `records.readMessages` / `session.deleteRuns` and the
 *   `records.*` procedures ({@link RUN_RECORDS}): `Session`'s store reads and
 *   deletion, one procedure per member, answered from the service's own
 *   session.
 * - `host.attach` / `host.focus` / `host.answer`: a window offering its host
 *   capabilities to its project's tasks, which the service calls over the
 *   attachment's stream and the window answers (see `hostCalls.ts`).
 * - `state.get` / `state.set`: the project's state store, which a window
 *   reads and writes here rather than opening the project's store itself.
 * - `file.write`: a window's write of a project file on a person's word
 *   (the editor's save, the accept of a task's output), which the service
 *   runs so it takes the write lane its tasks' edits take.
 */
import { hash } from 'node:crypto';

import { Order, Schema, Struct } from 'effect';
import { Rpc, RpcGroup, RpcSchema } from 'effect/rpc';

import {
  LaunchRefused,
  ResumeRefused,
  RunFailure,
  ToolsRefused,
} from '@texra-ai/worldline';
import {
  PROJECT_STORE_FORMAT,
  AgentRunListingEntrySchema,
  AgentRunQuerySchema,
  ProjectRunSchema,
  RUN_RECORDS,
  RunReferenceSchema,
  MessagePageQuerySchema,
  MessagePageSchema,
  RunDeletionSchema,
  RunEndSchema,
  RunIdSchema,
  OutcomeSchema,
  Rejected,
  RequestErrorSchema,
  RuntimeCommandSchema,
  StartRequestSchema,
  NonNegativeIntSchema,
  PositiveIntSchema,
  StoredMediaSchema,
} from '@texra-ai/worldline/schemas';
import { RpcServerMessageSchema } from '@texra/shared/rpcOverMessages';
import {
  CommitOrdinalSchema,
  SessionSubscriptionSchema,
  SessionViewInputSchema,
} from '@texra-ai/worldline/transcript';
import { Internal } from '@texra/shared/session/bridgeErrors';
import { RelayedViewInputSchema } from '@texra/shared/session/sessionFrames';
import { ExpectedFileSchema } from '@texra/controllers/session/projectFileWrite';
import {
  HostCapabilitySchema,
  HostAttachFrameSchema,
  WindowRpcs,
} from './hostCalls';
import type { ValueFamily } from '@texra-ai/worldline/plugins';

/**
 * The build every TeXRA bundle carries: the workspace version, stamped by
 * each bundler (`process.env.TEXRA_BUILD_VERSION`, replaced at build time).
 * The service reports it and a client retires an older one by it. It is not
 * a host product's own version: a preview VSIX is renumbered for the
 * Marketplace while the CLI and the desktop app of the same build are not,
 * so comparing those would retire a service of the very same build. An
 * unbundled run (tests, `tsx`) is `unknown`, which retires nothing.
 */
export const BUILD_VERSION: string =
  process.env.TEXRA_BUILD_VERSION || 'unknown';

/** The service gives clients this long to receive final rows before
 * closing the socket. A client seeing an interrupted read allows the
 * same interval for the disconnect to confirm a service shutdown. */
export const WATCH_END_DEADLINE = '5 seconds';

/** What `service.hello` and `texra service status` report. */
export const ServiceInfoSchema = Schema.Struct({
  /** The protocol the service speaks: {@link protocolDigest}. */
  protocol: Schema.NonEmptyString,
  /** The build that is serving: the package version. */
  version: Schema.String,
  pid: PositiveIntSchema,
  /** Where clients connect: the Unix socket path. */
  socket: Schema.String,
  startedAt: PositiveIntSchema,
  clients: NonNegativeIntSchema,
  /** Live tasks across projects. During a drain, only tasks still at work. */
  running: NonNegativeIntSchema,
  /** A drain is in progress: no new task starts here. */
  draining: Schema.Boolean,
});
export type ServiceInfo = typeof ServiceInfoSchema.Type;

/** The record a storage root's service claims once it listens, where a
 *  client finds it: a pointer to its socket.
 *  Its protocol and build are the hello's, read from the socket. */
const ServiceRecordSchema = ServiceInfoSchema.mapFields(
  Struct.pick(['pid', 'startedAt']),
).mapFields(Struct.assign({ socket: Schema.NonEmptyString }));
export type ServiceRecord = typeof ServiceRecordSchema.Type;

/** The storage root's running service: one row of the global root's
 *  current values, read and changed under its write lock. */
export const TEXRA_SERVICE: ValueFamily<ServiceRecord> = Object.freeze({
  name: 'texra-service',
  schema: ServiceRecordSchema,
});

/** The run a `task.start` or `task.resume` reached, and the commit of the
 *  activation it reached (`Run.activation`): a window's handle is for that
 *  activation, whatever later activation the run has by then. */
const TaskStarted = Schema.Struct({
  historyId: ProjectRunSchema.fields.historyId,
  runId: RunIdSchema,
  activation: CommitOrdinalSchema,
});
/** The address of an activation across service connections. */
export type TaskStarted = typeof TaskStarted.Type;

/** A stored result and the watch confirming it must name the same history. */
export const HISTORY_REPLACED =
  'The project history containing this task has been replaced.';

/** Why the service could not answer about a task for a reason of its own:
 *  it is shutting down, could not open the project, or its store refused a
 *  read or a write (a `task.start`/`task.resume` that reached no run, a
 *  watch, a listing, a deletion, a run's records, or the project's
 *  state). The service shows it nowhere: the window that asked presents
 *  it. */
export class TaskFailed extends Schema.TaggedError<TaskFailed>()('TaskFailed', {
  message: Schema.String,
}) {}

/** What `task.start` fails with: the service's own reason, or what the
 *  session's start failed with, as the class it is, so a window presents
 *  it as it would its own session's. */
const TaskStartFailed = Schema.Union([
  TaskFailed,
  LaunchRefused,
  ToolsRefused,
  RunFailure,
]);
/** What `task.resume` fails with: a start's failures, and the run that
 *  will not continue. */
const TaskResumeFailed = Schema.Union([
  ...TaskStartFailed.members,
  ResumeRefused,
]);

/** State keys' stored values, by key: a key's `value` absent when it is
 *  unset. */
const StoredStatesSchema = Schema.Record(
  Schema.String,
  Schema.Struct({ value: Schema.optional(Schema.Json) }),
);

/** The project a call addresses: its folder, as the client spells it. */
const workspace = Schema.String;

/** A start as the window's `session.start` took it, less the window's own
 *  tools, which a service cannot run: its case with a host's whole
 *  configuration, which the service takes and resolves nothing for. */
const ServiceStartSchema = StartRequestSchema.members[1];

type RecordMember = keyof typeof RUN_RECORDS;
const recordPayload = { workspace, run: RunReferenceSchema };
/** `Session.records`, one procedure per member of
 *  {@link RUN_RECORDS} named `records.<member>` (`records.readSetup`). A
 *  run the store does not hold reads as absent, as it does there. */
export type RecordRpc = {
  readonly [K in RecordMember]: Rpc.Rpc<
    `records.${K}`,
    Schema.Struct<typeof recordPayload>,
    (typeof RUN_RECORDS)[K],
    typeof TaskFailed
  >;
}[RecordMember];
// cast: `Rpc.make` over a computed tag types it `string`; each entry is
// the `RecordRpc` of its member by construction.
const RECORD_RPCS = Struct.keys(RUN_RECORDS).map((member) =>
  Rpc.make(`records.${member}`, {
    payload: recordPayload,
    success: RUN_RECORDS[member],
    error: TaskFailed,
  }),
) as ReadonlyArray<RecordRpc>;

/** The procedures, in one group. */
export const TexraRpcs = RpcGroup.make(
  Rpc.make('service.hello', {
    payload: { protocol: Schema.String },
    success: ServiceInfoSchema,
  }),
  Rpc.make('service.stop', { payload: { drain: Schema.Boolean } }),
  Rpc.make('tasks.list', {
    /** A task argument asks for every matching id, regardless of age. */
    payload: { prefix: Schema.optional(Schema.String) },
    success: Schema.Array(ProjectRunSchema),
  }),
  Rpc.make('task.watch', {
    // `workspace` names the project.
    payload: { workspace, subscribe: SessionSubscriptionSchema },
    success: RelayedViewInputSchema,
    error: TaskFailed,
    stream: true,
  }),
  Rpc.make('task.request', {
    payload: { workspace, request: RuntimeCommandSchema },
    success: OutcomeSchema,
    /** The runtime's own errors, and `Internal` for a handler that died. A
     *  request that does not decode never reaches the handler: `rpc`
     *  answers it with a defect. */
    error: RequestErrorSchema.mapMembers((members) => [...members, Internal]),
  }),
  Rpc.make('task.start', {
    payload: { workspace, start: ServiceStartSchema },
    /** The run that started: the asked id, or the one the launch resolved. */
    success: TaskStarted,
    error: TaskStartFailed,
  }),
  Rpc.make('task.resume', {
    /** `apiKeys`: as a start carries them. */
    payload: {
      workspace,
      runId: RunIdSchema,
      apiKeys: ServiceStartSchema.fields.apiKeys,
    },
    /** The run that resumed: the requested id and its activation. */
    success: TaskStarted,
    error: TaskResumeFailed,
  }),
  /** What the task's activation at `activation` ends with, once it ends:
   *  its stored end (`Run.result`, which fails when none was stored or it
   *  cannot be read) and `at`, the commit of that end.
   *  A window at or past that position has seen the end or the removal. */
  Rpc.make('task.result', {
    payload: TaskStarted.mapFields(Struct.assign({ workspace })),
    success: RunEndSchema.mapFields(Struct.assign({ at: CommitOrdinalSchema })),
    error: TaskFailed,
  }),
  /** `Session.listRuns`: the runs a person started in the project, newest
   *  first. */
  Rpc.make('session.listRuns', {
    payload: { workspace, query: AgentRunQuerySchema },
    success: Schema.Array(AgentRunListingEntrySchema),
    error: TaskFailed,
  }),
  /** The base64 text of a stored image or other media item. */
  Rpc.make('session.readMedia', {
    payload: { workspace, media: StoredMediaSchema },
    success: Schema.String,
    error: TaskFailed,
  }),
  Rpc.make('records.readMessages', {
    payload: { ...recordPayload, query: MessagePageQuerySchema },
    success: MessagePageSchema,
    error: TaskFailed,
  }),
  /** `Session.deleteRuns`: delete one stored run, or every one; a run the
   *  service still runs is skipped and reported as `active`. */
  Rpc.make('session.deleteRuns', {
    payload: {
      workspace,
      target: Schema.Union([RunIdSchema, Schema.Literal('all')]),
    },
    success: RunDeletionSchema,
    error: TaskFailed,
  }),
  ...RECORD_RPCS,
  Rpc.make('host.attach', {
    payload: {
      workspace,
      capabilities: Schema.Array(HostCapabilitySchema),
    },
    success: HostAttachFrameSchema,
    error: TaskFailed,
    stream: true,
  }),
  /** Keys of the project's state store, as they are stored now. */
  Rpc.make('state.get', {
    payload: { workspace, keys: Schema.Array(Schema.String) },
    success: StoredStatesSchema,
    error: TaskFailed,
  }),
  /** Store `next` under keys of the project's state store in one step (an
   *  absent value clears its key); with `ifCurrent`, only while the stored
   *  values are still those. Answers whether it was written. */
  Rpc.make('state.set', {
    payload: {
      workspace,
      next: StoredStatesSchema,
      ifCurrent: Schema.NullOr(StoredStatesSchema),
    },
    success: Schema.Boolean,
    error: TaskFailed,
  }),
  /** `writeFileIfUnchanged` in the service: write the file at the absolute
   *  `path` while it is as `expected`. Answers whether it was written. The
   *  service is not a containment boundary: it runs as the user whose
   *  windows connect over a socket only that user can open, and a window can
   *  write any file the user can. Which path a surface may name is decided
   *  in the window before the call, and an accept may name a file outside
   *  the workspace, as a task's tools may. */
  Rpc.make('file.write', {
    payload: {
      path: Schema.String,
      contents: Schema.String,
      expected: ExpectedFileSchema,
    },
    success: Schema.Boolean,
    error: Rejected,
  }),
  Rpc.make('host.focus', { payload: { attachment: Schema.String } }),
  /** A window's reply to one of the service's calls on it (`WindowRpcs`),
   *  as `rpc`'s own message. */
  Rpc.make('host.answer', {
    payload: { attachment: Schema.String, message: RpcServerMessageSchema },
  }),
);

/** First 12 hex digits of the sha256 of a value's JSON text. */
const digest12 = (value: unknown): string =>
  hash('sha256', JSON.stringify(value), 'hex').slice(0, 12);

/** A procedure's shape: its payload, success and error schemas as JSON
 *  Schema, digested. A stream's success is its element and its error. What
 *  JSON Schema does not show (an opaque `Schema.declare`, a `Schema.Json`
 *  field) is not in the shape. */
const shapeOf = (rpc: Rpc.AnyWithProps): string => {
  const success = rpc.successSchema;
  const schemas = RpcSchema.isStreamSchema(success)
    ? [rpc.payloadSchema, success.success, success.error, rpc.errorSchema]
    : [rpc.payloadSchema, success, rpc.errorSchema];
  return digest12(schemas.map((schema) => Schema.toJsonSchemaDocument(schema)));
};

/** Every procedure's shape by name: the service's, and the ones a window
 *  serves it over `host.attach` and `host.answer` (`window.<tag>`), whose
 *  messages those two carry as JSON. */
export const procedureShapes = (): Readonly<Record<string, string>> =>
  Object.fromEntries([
    ...[...TexraRpcs.requests].map(
      ([tag, rpc]) => [tag, shapeOf(rpc)] as const,
    ),
    ...[...WindowRpcs.requests].map(
      ([tag, rpc]) => [`window.${tag}`, shapeOf(rpc)] as const,
    ),
  ]);

let digest: string | undefined;

/**
 * The protocol's identity: the digest of {@link procedureShapes}, the view
 * inputs `task.watch` relays unread and the project store format. A client
 * and a service
 * with one digest speak the same protocol; with two, the newer build
 * retires the older (`isOlder`, `client.ts`), and a build that is neither
 * (a development build) restarts the service. `service.hello` and
 * `service.stop` keep their shapes across versions, so an older client can
 * still stop a newer service (`protocolStability.vitest.ts` pins them).
 *
 * Computed by the first hello, not at import: it walks every schema of the
 * protocol, and most commands never reach the service.
 */
export const protocolDigest = (): string =>
  (digest ??= digest12([
    // A service that understands the RPCs but writes a different project
    // history must finish its tasks before the new host attaches.
    PROJECT_STORE_FORMAT,
    Schema.toJsonSchemaDocument(SessionViewInputSchema),
    // Code-unit order: the two ends of a link may run under different locales.
    Object.entries(procedureShapes()).toSorted(([a], [b]) =>
      Order.String(a, b),
    ),
  ]));
