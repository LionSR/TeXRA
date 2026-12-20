/**
 * Format-agnostic intermediate representation for exporting a conversation.
 *
 * `ExportNode` is what `session.records.readConversation(runId)` returns
 * for each message, for an app's format specs and text views to consume. It
 * is host-neutral and carries no provider-specific types. An app that sends
 * an export across a process edge validates it with `ExportNodeSchema`.
 */

import { Schema, Struct } from 'effect';

import { MessageSourceSchema } from './agentConfig.js';
import { RunIdSchema } from './identifiers.js';
import { CommitOrdinalSchema } from './sessionEvent.js';
import { MediaAttachmentKindSchema } from './toolCard';

// ============================================================
// Intermediate representation — format-agnostic
// ============================================================

const UserPartSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal('text'), text: Schema.String }),
  Schema.Struct({
    type: Schema.Literal('attachment'),
    attachmentType: MediaAttachmentKindSchema,
  }),
]);

const MessageSenderSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('run'),
    runId: RunIdSchema,
    label: Schema.optional(Schema.String),
    /** A link is valid only while this same run holds the id. */
    createdAt: Schema.optional(CommitOrdinalSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('notification'),
    source: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal('self') }),
]);

/** A message from another run, a host notice or the receiving run's own note. */
export type MessageSender = typeof MessageSenderSchema.Type;

/** One node of a run's conversation as an export reads it. */
export const ExportNodeSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('user-message'),
    /** Who sent the message, or where the person wrote it. Quoted context
     * and delivery keys belong to the live turn. */
    from: Schema.optional(
      Schema.Union([
        MessageSenderSchema,
        MessageSourceSchema.mapFields(Struct.omit(['deliveryId', 'context'])),
      ]),
    ),
    parts: Schema.Array(UserPartSchema),
  }),
  Schema.Struct({
    kind: Schema.Literal('assistant-text'),
    text: Schema.String,
  }),
  /** Provider reasoning; document exports omit it, text views may show it. */
  Schema.Struct({ kind: Schema.Literal('thinking'), text: Schema.String }),
  /** `input` is the call's raw arguments; each renderer serializes them. */
  Schema.Struct({
    kind: Schema.Literal('tool-call'),
    name: Schema.String,
    input: Schema.Unknown,
  }),
  /** `text` is what the model read; `value`, the structured result the call
   *  recorded (a script's return), when it recorded one. */
  Schema.Struct({
    kind: Schema.Literal('tool-result'),
    text: Schema.String,
    value: Schema.optional(Schema.Json),
  }),
  Schema.Struct({ kind: Schema.Literal('web-search'), query: Schema.String }),
]);
/** One node of a run's conversation as an export reads it. */
export type ExportNode = typeof ExportNodeSchema.Type;
