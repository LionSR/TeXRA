/**
 * The tool card and tool-use log schemas every host reads. They carry no IPC
 * `command` wrapper, so both the outbound and inbound message modules can
 * compose them without a circular import.
 */
import { Schema, Struct } from 'effect';

import { FollowUpSenderSchema } from './followUp';
import { StoredMediaSchema } from './historyMessage';
import type { EditRecord, FinishedToolResult } from './toolResult';

// ============================================================
// Shared Field Schemas
// ============================================================

/** Coarse media-attachment classification: `image` vs everything else. */
export const MediaAttachmentKindSchema = Schema.Literals(['image', 'document']);
/** An attachment's media kind: `image` or `document`. */
export type MediaAttachmentKind = typeof MediaAttachmentKindSchema.Type;

/**
 * `userMessage` row payload: attachment kind + count only — never
 * bytes — so the archived conversation can render `[image attachment]` /
 * `[document attachment]` markers for media that was sent to the model but
 * only ever lived in the provider message, not the transcript row.
 * `media` is what a follow-up attached, by address (the follow-up's row
 * links the blobs), so "Fork from here" puts it back in the fork's composer
 * beside the text without a file to re-read.
 * `scriptDelivery` marks a background script's delivery, whose text is the
 * summary of its facts (the delivery's own row keeps them typed).
 * `from` is who put the message on the run, as its follow-up names them
 * (for a child's opening instruction, its parent), so a reader draws another
 * run's report or a host's notice as theirs and never as the person's own
 * words. `logUserMessage` always writes it; a row without it reads as the
 * person's.
 */
export const UserMessagePayloadSchema = Schema.Struct({
  from: Schema.optional(FollowUpSenderSchema),
  attachments: Schema.optional(Schema.Array(MediaAttachmentKindSchema)),
  media: Schema.optional(Schema.Array(StoredMediaSchema)),
  scriptDelivery: Schema.optional(Schema.Literal(true)),
});

/**
 * The one status of a tool call: carried by `tool.end`, applied onto the
 * card, and read by every renderer. A failed call is `failed`; there is no
 * side-channel error flag beside it.
 */
export const TOOL_CALL_STATUS = {
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;
export const ToolCallStatusSchema = Schema.Enum(TOOL_CALL_STATUS);
/** Where a tool call stands: in progress, completed or failed. */
export type ToolCallStatus = typeof ToolCallStatusSchema.Type;

/**
 * A card a tool states itself instead of one the projection derives from its
 * tool name: what a plugin reporting an external agent's work (a patch, a
 * thread, a turn) shows. Plain data in the generic section kinds every renderer
 * already paints, so the projection stays plugin-agnostic.
 */
export const ToolCardSchema = Schema.Struct({
  /** The row header, in place of the tool's display name. */
  title: Schema.String,
  sections: Schema.Array(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal('text'),
        label: Schema.String,
        text: Schema.String,
      }),
      Schema.Struct({
        kind: Schema.Literal('status'),
        label: Schema.String,
        status: ToolCallStatusSchema,
      }),
      Schema.Struct({
        kind: Schema.Literal('identifier'),
        label: Schema.String,
        value: Schema.String,
      }),
      Schema.Struct({
        kind: Schema.Literal('badges'),
        label: Schema.String,
        badges: Schema.Array(Schema.String),
      }),
      Schema.Struct({
        kind: Schema.Literal('fileList'),
        label: Schema.String,
        files: Schema.Array(
          Schema.Struct({
            path: Schema.String,
            note: Schema.optional(Schema.String),
          }),
        ),
      }),
    ]),
  ),
});
/** A card a tool states itself (`ToolCardSchema`). */
export type ToolCard = typeof ToolCardSchema.Type;

/**
 * An MCP tool call's output: its status, its structured content, and its
 * content blocks. A server need not emit this shape; the tool row shows
 * output that does not parse as it came.
 */
export const McpToolOutputSchema = Schema.Struct({
  status: Schema.optional(Schema.NullOr(ToolCallStatusSchema)),
  structuredContent: Schema.optional(Schema.NullOr(Schema.Unknown)),
  contentBlocks: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Record(Schema.String, Schema.Unknown))),
  ),
});
/** The output an MCP tool call reports (`McpToolOutputSchema`). */
export type McpToolOutput = typeof McpToolOutputSchema.Type;

const ToolUseLogSchema = Schema.Struct({
  toolName: Schema.String,
  input: Schema.optional(Schema.Unknown),
  output: Schema.optional(Schema.Unknown),
  summary: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  /** The one spelling of a command row's exit code: the builder that owns the
   *  code states it here, and renderers read it instead of scraping prose. */
  exitCode: Schema.optional(Schema.Int),
  status: Schema.optional(ToolCallStatusSchema),
  card: Schema.optional(ToolCardSchema),
});
/** A tool call's card as its rows state it. `edits` names the files the call
 *  changes: recorded once it completes, and never for one that failed. */
export type ToolUseLog = typeof ToolUseLogSchema.Type & {
  readonly edits?: readonly EditRecord[];
};

/**
 * A card a run without a run history (an agent-CLI child's) closes or
 * updates, as its `tool.end` stores it: what its tool last stated, in JSON,
 * without the status the row states.
 */
export const ToolCardEndSchema = ToolUseLogSchema.mapFields(
  Struct.omit(['status']),
).mapFields(
  Struct.assign({
    input: Schema.optional(Schema.Json),
    output: Schema.optional(Schema.Json),
  }),
);
/** A `tool.end`'s card ({@link ToolCardEndSchema}). */
export type ToolCardEnd = typeof ToolCardEndSchema.Type;

/**
 * A tool card as the transcript holds it: what its tool states, the status
 * its `tool.start` or `tool.end` gave it and, for a call with a run
 * history, the result its `tool.result` stored, which the card shows in
 * place of the stated output, summary and error.
 */
export type ToolCallLog = ToolUseLog & {
  readonly status: ToolCallStatus;
  readonly result?: FinishedToolResult;
  /** The dispatcher finished the call without running its body. */
  readonly skipped?: true;
};

export const WebSearchPayloadSchema = Schema.Struct({
  query: Schema.optional(Schema.String),
});
