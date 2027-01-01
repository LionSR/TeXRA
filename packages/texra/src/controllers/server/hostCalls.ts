/**
 * What the service asks of a window: the host capabilities a run uses while
 * it runs in the service (a file's diagnostics, an inline criticism, comment
 * threads, a PDF to open, a page to draw, a notice to show). The window
 * serves them (`WindowRpcs`) and the service calls them, over the service's
 * own protocol turned around: a window offers the capabilities it has when it
 * attaches (`host.attach`), the service's `rpc` messages reach it as frames
 * of that stream, and the window's replies go back with `host.answer`. A
 * call's result enters the
 * run's history only through the tool result that used it.
 */
import { Duration, Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/rpc';

import {
  LaunchNoticeSchema,
  RequestShowErrorPayloadSchema,
} from '@texra-ai/worldline/schemas';
import { RpcClientMessageSchema } from '@texra/shared/rpcOverMessages';
import { BOT_REQUEST_WITHIN } from '@texra/shared/session/botReview';
import {
  PageLookSchema,
  PageReportSchema,
} from '@texra/shared/session/livePage';
import {
  CoordinateRequestSchema,
  CoordinateResultSchema,
} from '@texra/tools/CoordinateTool';
import {
  CommentRequestSchema,
  CommentThreadSchema,
  DiagnosticReadSchema,
  ManualCriticismEntrySchema,
} from '@texra/tools/editorHost';

/** The runtime's notices, by event, as a window presents them: the one a
 *  refused launch carries among them. */
const NoticeSchema = Schema.Union([
  LaunchNoticeSchema,
  Schema.Struct({
    event: Schema.Literal('requestShowError'),
    payload: RequestShowErrorPayloadSchema,
  }),
]);
export type Notice = typeof NoticeSchema.Type;

/** Why a host call did not complete: the window's own words when it
 *  carried the call out and failed, or the service's when no window of the
 *  project is open, a window did not answer in time, or it went before it
 *  replied. The service reports it as the capability's own failure. */
export class HostCallFailed extends Schema.TaggedError<HostCallFailed>()(
  'HostCallFailed',
  { message: Schema.String },
) {}

/**
 * The calls a window serves its project's tasks, one procedure per
 * capability. A run waits on the requests below, each for as long as
 * {@link ASKED_WITHIN} says, an instruction to another task or a Slack send
 * `BOT_REVIEW_WINDOW` longer, for a member to review it. `notices` and
 * `filesWritten` are told: the service waits only until the window has them,
 * and the window says itself when it could not carry one out.
 */
export const WindowRpcs = RpcGroup.make(
  Rpc.make('readDiagnostics', {
    payload: DiagnosticReadSchema,
    success: Schema.String,
    error: HostCallFailed,
  }),
  Rpc.make('addCriticism', {
    payload: { entry: ManualCriticismEntrySchema },
    success: Schema.Boolean,
    error: HostCallFailed,
  }),
  Rpc.make('inlineComments', {
    payload: { request: CommentRequestSchema },
    success: Schema.Array(CommentThreadSchema),
    error: HostCallFailed,
  }),
  Rpc.make('coordinate', {
    payload: CoordinateRequestSchema,
    success: CoordinateResultSchema,
    error: HostCallFailed,
  }),
  Rpc.make('openPdf', {
    payload: { path: Schema.String, preserveFocus: Schema.Boolean },
    error: HostCallFailed,
  }),
  Rpc.make('drawPage', {
    payload: PageLookSchema,
    success: PageReportSchema,
    error: HostCallFailed,
  }),
  // The runtime's notices and its approval-policy denials, which a window
  // with `emit` presents.
  Rpc.make('notices', { payload: { notice: NoticeSchema } }),
  // Files a task of the project wrote past the editor's own write path, as
  // the service's announcer heard them from the task's rows.
  Rpc.make('filesWritten', {
    payload: { absolutePaths: Schema.Array(Schema.String) },
  }),
);

/** What a window can do for a run: each capability is the procedure a
 *  window offers to be called with, and `slack` that its `coordinate`
 *  takes Slack requests too. */
export const HostCapabilitySchema = Schema.Literals([
  'readDiagnostics',
  'addCriticism',
  'inlineComments',
  'coordinate',
  'slack',
  'openPdf',
  'drawPage',
  'notices',
  'filesWritten',
] satisfies ReadonlyArray<RpcGroup.Rpcs<typeof WindowRpcs>['_tag'] | 'slack'>);
export type HostCapability = typeof HostCapabilitySchema.Type;

/** Time for the host to do the work, excluding a remote review. */
export const ASKED_WITHIN = Object.freeze({
  readDiagnostics: Duration.minutes(2),
  addCriticism: Duration.seconds(10),
  inlineComments: Duration.seconds(10),
  coordinate: BOT_REQUEST_WITHIN,
  openPdf: Duration.seconds(30),
  drawPage: Duration.seconds(30),
} satisfies Partial<Record<HostCapability, Duration.Duration>>);

/** A frame of `host.attach`: the attachment's id first, then the service's
 *  calls on the window, each one of `rpc`'s messages to the window's
 *  `WindowRpcs` server. */
export const HostAttachFrameSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('attached'),
    attachment: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal('call'),
    message: RpcClientMessageSchema,
  }),
]);
export type HostAttachFrame = typeof HostAttachFrameSchema.Type;
