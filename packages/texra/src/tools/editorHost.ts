/**
 * The host editor's capabilities TeXRA's tools use: a file's diagnostics, an
 * inline criticism, comment threads, a PDF in the host's viewer and a page
 * drawn, read by a session's storage root. A composition's reading is its
 * window table's
 * (`makeWindowTable`): what the project's attached windows offer, routed to
 * the one focused last. The same reading serves the harness's
 * `HostCapabilities`, one capability per offered member, so a tool that
 * declares a member is offered exactly while a window offers it: one owner
 * for the capability and its code.
 */
import { Context, type Effect, Layer, Schema } from 'effect';
import { HostCapabilities } from '@texra-ai/worldline/plugins';
import type {
  CoordinateRequestSchema,
  CoordinateResultSchema,
} from './CoordinateTool';

import {
  CriticismConfidenceSchema,
  CriticismSeveritySchema,
} from '@texra/latex/criticismParser';
import type { PageLook, PageReport } from '@texra/shared/session/livePage';
import { DiagnosticCommandSchema } from '@texra/tools/diagnosticFormatting';

/** A resolved path and the report to prepare before answering the service. */
export const DiagnosticReadSchema = Schema.Struct({
  path: Schema.String,
  command: DiagnosticCommandSchema,
});
export type DiagnosticRead = typeof DiagnosticReadSchema.Type;

/** One critique the diagnostics tool adds as an editor diagnostic. */
export const ManualCriticismEntrySchema = Schema.Struct({
  /** Absolute path resolved by the diagnostics tool. */
  absolutePath: Schema.String,
  /** 1-based line number. */
  line: Schema.Int,
  message: Schema.String,
  /** Mapped to DiagnosticSeverity by the host. */
  severity: CriticismSeveritySchema,
  /** Appended to the message as `(S/C)`. */
  confidence: CriticismConfidenceSchema,
});
export type ManualCriticismEntry = typeof ManualCriticismEntrySchema.Type;

/** A comment thread on a file range, in the editor's Comments UI. */
export const CommentThreadSchema = Schema.Struct({
  threadId: Schema.String,
  absolutePath: Schema.String,
  /** 1-based, as `endLine` is. */
  line: Schema.Int,
  endLine: Schema.Int,
  resolved: Schema.Boolean,
  comments: Schema.Array(
    Schema.Struct({ author: Schema.String, body: Schema.String }),
  ),
});
export type CommentThread = typeof CommentThreadSchema.Type;

/** One use of the editor's comment threads. */
export const CommentRequestSchema = Schema.Union([
  Schema.Struct({
    command: Schema.Literal('add'),
    absolutePath: Schema.String,
    line: Schema.Int,
    endLine: Schema.Int,
    body: Schema.String,
  }),
  Schema.Struct({
    command: Schema.Literal('reply'),
    threadId: Schema.String,
    body: Schema.String,
  }),
  Schema.Struct({
    command: Schema.Literals(['resolve', 'unresolve']),
    threadId: Schema.String,
  }),
  Schema.Struct({
    command: Schema.Literal('list'),
    /** The one file whose threads are listed; absent for every file. */
    absolutePath: Schema.optional(Schema.String),
  }),
]);
export type CommentRequest = typeof CommentRequestSchema.Type;

type Coordinate = (
  request: typeof CoordinateRequestSchema.Type,
) => Effect.Effect<typeof CoordinateResultSchema.Type, Error>;

/** What a host's editor offers one session; a member left out is not offered. */
export interface EditorCapabilities {
  /** Inspect or direct work in other projects of this window. */
  readonly coordinate?: Coordinate;
  /** Whether `coordinate` also takes requests that use the connected
   *  member's Slack access. */
  readonly slack?: true;
  /** The requested report, without the tool's display path. */
  readonly readDiagnostics?: (
    request: DiagnosticRead,
  ) => Effect.Effect<string, Error>;
  /** Add one critique; false where inline criticism is off. */
  readonly addCriticism?: (
    entry: ManualCriticismEntry,
  ) => Effect.Effect<boolean, Error>;
  /** Use the editor's comment threads. Answers the threads listed, or the
   *  one opened or changed: none when no thread has the id. */
  readonly inlineComments?: (
    request: CommentRequest,
  ) => Effect.Effect<readonly CommentThread[], Error>;
  /** Show the PDF at the absolute `path` in the host's viewer. */
  readonly openPdf?: (request: {
    readonly path: string;
    readonly preserveFocus: boolean;
  }) => Effect.Effect<void, Error>;
  /** Draw a page of the project as a live view would, out of sight, or look
   *  at the copy on the person's screen. */
  readonly drawPage?: (look: PageLook) => Effect.Effect<PageReport, Error>;
}

/** The host capabilities an editor serves (`HostCapabilities`): its
 *  attached members, so a tool's `hostCapability` that names none fails to
 *  compile. */
export type EditorCapability = keyof EditorCapabilities;

/** What the editor tools read: the capabilities offered for a session's
 *  storage root ({} for none). */
interface EditorHostShape {
  readonly at: (storage: string) => EditorCapabilities;
}

/** The composition's editor reading, served to the editor tools through
 *  their plugins' process layers. */
export class EditorHost extends Context.Service<EditorHost, EditorHostShape>()(
  '@texra-ai/texra/tools/EditorHost',
) {}

/** An editor reading that is also the harness's `HostCapabilities`: the
 *  members it offers a storage root, by name. */
export interface EditorRegistry extends EditorHostShape {
  readonly of: (storage: string) => ReadonlySet<string>;
}

/** The registry over `at`: a storage root's capabilities are the members the
 *  host left defined. */
export const editorRegistry = (
  at: (storage: string) => EditorCapabilities,
): EditorRegistry => ({
  at,
  of: (storage) =>
    new Set(
      Object.entries(at(storage)).flatMap(([member, value]) =>
        value === undefined ? [] : [member],
      ),
    ),
});

/** `editors` for a plugin of editor tools: what its tools call, and the
 *  capabilities that decide whether each is offered. */
export const editorLayer = (editors: EditorRegistry) =>
  Layer.merge(
    Layer.succeed(EditorHost)(editors),
    Layer.succeed(HostCapabilities)(editors),
  );
