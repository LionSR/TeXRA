/**
 * The host editor's capabilities TeXRA's tools use: a file's diagnostics, an
 * inline criticism, and a PDF in the host's viewer, read by a session's
 * storage root. A composition's reading is its window table's
 * (`makeWindowTable`): what the project's attached windows offer, routed to
 * the one focused last. The same reading serves the harness's
 * `HostCapabilities`, one capability per offered member, so a tool that
 * declares a member is offered exactly while a window offers it: one owner
 * for the capability and its code.
 */
import { Context, type Effect, Schema } from 'effect';
import { RunIdSchema } from '@texra-ai/worldline/schemas';

import {
  CriticismConfidenceSchema,
  CriticismSeveritySchema,
} from '@texra/latex/criticismParser';
import { DiagnosticCommandSchema } from '@texra/tools/diagnosticFormatting';

/**
 * The host could not read a file's diagnostics. The message says why: the
 * LaTeX build the read triggers faulted, the host's diagnostics collection
 * threw, or, for a service window, it closed before answering or did not
 * answer in time.
 */
export class DiagnosticsReadFailed extends Schema.TaggedError<DiagnosticsReadFailed>()(
  'DiagnosticsReadFailed',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/** The host's viewer refused a PDF the tool had already located on disk. */
export class PdfOpenFailed extends Schema.TaggedError<PdfOpenFailed>()(
  'PdfOpenFailed',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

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

const destination = { project: Schema.NonEmptyString, task: RunIdSchema };
export const CoordinateRequestSchema = Schema.Struct({
  runId: RunIdSchema,
  input: Schema.Union([
    Schema.Struct({
      action: Schema.Literal('list'),
      project: Schema.optional(Schema.NullOr(Schema.NonEmptyString)),
    }),
    Schema.Struct({ action: Schema.Literal('result'), ...destination }),
    Schema.Struct({
      action: Schema.Literal('start'),
      project: Schema.NonEmptyString,
      instruction: Schema.NonEmptyString,
    }),
    Schema.Struct({
      action: Schema.Literal('send'),
      ...destination,
      instruction: Schema.NonEmptyString,
    }),
  ]),
});

/** The same values cross the window connection and reach a script. */
export const CoordinateResultSchema = Schema.Union([
  Schema.Array(
    Schema.Struct({
      project: Schema.String,
      total: Schema.Int,
      tasks: Schema.Array(
        Schema.Struct({
          task: RunIdSchema,
          title: Schema.String,
          status: Schema.String,
          updated: Schema.Finite,
          acceptsMessages: Schema.Boolean,
        }),
      ),
    }),
  ),
  Schema.Struct({
    ...destination,
    status: Schema.String,
    reply: Schema.NullOr(Schema.String),
    truncated: Schema.Boolean,
    files: Schema.Array(Schema.String),
  }),
  Schema.Struct({ ...destination, status: Schema.String }),
  Schema.Struct({ status: Schema.Literal('declined'), message: Schema.String }),
]);

/** What a host's editor offers one session; a member left out is not offered. */
export interface EditorCapabilities {
  /** Inspect or direct work in other projects of this window. */
  readonly coordinate?: (
    request: typeof CoordinateRequestSchema.Type,
  ) => Effect.Effect<typeof CoordinateResultSchema.Type, Error>;
  /** The requested report, without the tool's display path. */
  readonly readDiagnostics?: (
    request: DiagnosticRead,
  ) => Effect.Effect<string, DiagnosticsReadFailed>;
  /** Add one critique; false where inline criticism is off. */
  readonly addCriticism?: (
    entry: ManualCriticismEntry,
  ) => Effect.Effect<boolean, Error>;
  /** Show the PDF at the absolute `path` in the host's viewer. */
  readonly openPdf?: (request: {
    readonly path: string;
    readonly preserveFocus: boolean;
  }) => Effect.Effect<void, PdfOpenFailed>;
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

/** The members of a host-capability record it offers: the keys whose value
 *  the host left defined. One owner for "which members are offered", read by
 *  the editor registry and the setup plugin's `serves`. */
export const offeredMembers = <R extends object>(record: R): string[] =>
  Object.entries(record).flatMap(([member, value]) =>
    value === undefined ? [] : [member],
  );

/** The registry over `at`, whose offered members are its capabilities. */
export const editorRegistry = (
  at: (storage: string) => EditorCapabilities,
): EditorRegistry => ({
  at,
  of: (storage) => new Set(offeredMembers(at(storage))),
});
