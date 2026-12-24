/**
 * The session procedures. The extension's webviews and the desktop renderer
 * call them over `postMessage`, one connection per session. A trace viewer
 * has the entire document in its own page and calls them locally.
 *
 * `SessionRpcs` are the procedures a host's bridge serves per port
 * (`SessionBridge`) and a frontend calls (`sessionTransport.ts`):
 *
 * - `session.frames`: one complete read per visible update. The host omits
 *   cursor-only reads. A new transcript set replaces the call.
 * - `session.host`: what the host renders but does not own, each time its
 *   producers write it.
 * - `session.actions`: the host acting on state the surface owns (the
 *   composer's Send, a selection), the ones it sent before the
 *   surface listened first.
 * - `session.request` and `host.request`: one runtime or host command,
 *   answered with its outcome or the error it failed with, as the class.
 *
 * Every message on the channel is an envelope ({@link ClientEnvelopeSchema}
 * up, {@link ServerEnvelopeSchema} down): the session it belongs to, the
 * frontend instance that sent or is answered, and one of `rpc`'s own
 * messages.
 */
import { Predicate, Schema } from 'effect';
import { Rpc, type RpcClient, RpcGroup } from 'effect/rpc';

import {
  OutcomeSchema,
  RuntimeCommandSchema,
  RunIdSchema,
  StoredMediaSchema,
} from '@texra-ai/worldline/schemas';
import {
  CommitOrdinalSchema,
  SessionSubscriptionSchema,
  type SessionViewInput,
} from '@texra-ai/worldline/transcript';
import {
  RpcClientMessageSchema,
  RpcServerMessageSchema,
} from '../rpcOverMessages';
import { BridgeErrorSchema } from './bridgeErrors';
import { HostCommandSchema } from './hostRequest';
import { HostSnapshotSchema } from './hostSnapshot';
import { PageLookSchema } from './livePage';
import { LaunchPatchSchema } from './surface';

/** What the host answers a `host.request` with: the pickers and
 *  the drop return the paths they accepted, a polish returns its text, a
 *  stored image its absolute path, the workspace's file I/O a listing, a
 *  file's contents, a picture, a file's bytes, or a write refused because the file changed
 *  since it was read; everything else is done. */
const HostOutcomeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('done') }),
  Schema.Struct({
    kind: Schema.Literal('files'),
    paths: Schema.Array(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal('text'), text: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal('savedImage'),
    path: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal('entries'),
    entries: Schema.Array(
      Schema.Struct({ path: Schema.String, isDirectory: Schema.Boolean }),
    ),
  }),
  Schema.Struct({ kind: Schema.Literal('contents'), contents: Schema.String }),
  /** A picture of the project as a `data:` address an `<img>` draws. */
  Schema.Struct({ kind: Schema.Literal('image'), url: Schema.String }),
  /** Any file of the project as a `data:` address. */
  Schema.Struct({ kind: Schema.Literal('data'), url: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('changedOnDisk') }),
]);
export type HostOutcome = typeof HostOutcomeSchema.Type;

/** The host-initiated surface actions, and only these. */
const HostSurfaceActionSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('selectNew') }),
  Schema.Struct({
    kind: Schema.Literal('select'),
    runId: Schema.NullOr(RunIdSchema),
  }),
  /** A run the window started, in the host's view as of commit `cursor`:
   *  the surface's view, framed after the host's, selects it on arrival. */
  Schema.Struct({
    kind: Schema.Literal('selectOnArrival'),
    runId: RunIdSchema,
    cursor: CommitOrdinalSchema,
    /** A fork and its unsent message arrive in one action. */
    draft: Schema.optional(
      Schema.Struct({
        text: Schema.String,
        images: Schema.Array(
          Schema.Struct({
            ...StoredMediaSchema.fields,
            reference: Schema.NonEmptyString,
          }),
        ),
      }),
    ),
  }),
  /** Show Sessions (`texra.showProgressView`): a surface on the New-task
   *  state opens `runId`, the newest session; one already showing a
   *  session keeps it. The surface decides, since only it knows. */
  Schema.Struct({ kind: Schema.Literal('showSessions'), runId: RunIdSchema }),
  /** The run accelerator: the composer's Send for the surface's resolved
   *  selection, a follow-up to the selected stream or a launch. */
  Schema.Struct({ kind: Schema.Literal('submit') }),
  /** A change to the launcher's form the host makes: the run Run again…
   *  opens it on. */
  Schema.Struct({ kind: Schema.Literal('launch'), patch: LaunchPatchSchema }),
  /** Draw a page for the agent that wrote it, out of sight. The surface
   *  answers with `pageDrawn` under the same `id`. */
  Schema.Struct({
    kind: Schema.Literal('drawPage'),
    id: Schema.String,
    look: PageLookSchema,
  }),
]);
export type HostSurfaceAction = typeof HostSurfaceActionSchema.Type;

/**
 * A view input on its way from the session that read it to a window's page,
 * through the service's socket and the host's channel. The store checks each
 * row as it reads it, both ends of either hop are one build (a service of
 * another shape is refused, `protocolDigest`), and an input is already JSON,
 * so a hop checks that it is an input and passes it on. Checking each row in
 * full four more times cost about as much as reading the history. On `Any`,
 * because `Unknown` walks the whole value to encode it.
 */
export const RelayedViewInputSchema = Schema.Any.pipe(
  Schema.refine(
    (value): value is SessionViewInput =>
      Predicate.hasProperty(value, '_tag') && typeof value._tag === 'string',
    { expected: 'a session view input' },
  ),
);

/** The procedures of one session's connection, served by the host. */
export const SessionRpcs = RpcGroup.make(
  Rpc.make('session.frames', {
    payload: SessionSubscriptionSchema,
    success: Schema.Array(RelayedViewInputSchema),
    stream: true,
  }),
  Rpc.make('session.host', { success: HostSnapshotSchema, stream: true }),
  Rpc.make('session.actions', {
    success: HostSurfaceActionSchema,
    stream: true,
  }),
  Rpc.make('session.request', {
    payload: { request: RuntimeCommandSchema },
    success: OutcomeSchema,
    error: BridgeErrorSchema,
  }),
  Rpc.make('host.request', {
    payload: { request: HostCommandSchema },
    success: HostOutcomeSchema,
    error: BridgeErrorSchema,
  }),
);

/** A local client uses the same payloads and results. Calls return streams
 *  or effects directly, with no transport errors, queues or discarded results. */
export type LocalSessionClient = {
  readonly [R in RpcGroup.Rpcs<typeof SessionRpcs> as R['_tag']]: (
    payload: Rpc.Payload<R>,
  ) => RpcClient.RpcClient.Result<R, never, false, false>;
};

const envelopeFields = {
  session: Schema.NonEmptyString,
  client: Schema.NonEmptyString,
};

/**
 * One message on a session channel. `client` names the frontend instance:
 * a webview that reloads on the same port starts again with a new one, so
 * the host drops what is still in flight for the old instance instead of
 * answering the new one with it. Up, the frontend's client message; down,
 * the host's server message.
 */
export const ClientEnvelopeSchema = Schema.Struct({
  ...envelopeFields,
  message: RpcClientMessageSchema,
});

/** {@link ClientEnvelopeSchema}'s answer: the host's server message. */
export const ServerEnvelopeSchema = Schema.Struct({
  ...envelopeFields,
  message: RpcServerMessageSchema,
});

/** A message as one end posts it: up, a client's; down, a server's. */
export type SessionWire =
  | typeof ClientEnvelopeSchema.Type
  | typeof ServerEnvelopeSchema.Type;
