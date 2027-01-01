// Third-party imports
import { Schema } from 'effect';

/** Bot, team and member IDs supplied by Slack. */
export const SlackId = Schema.NonEmptyString.check(
  Schema.isPattern(/^[A-Z][A-Z0-9]{1,39}$/),
);

/** The member name comes from an authorized Slack user token.
 * A bot-only connection has no personal access. */
export const SlackAccount = Schema.Struct({
  team: SlackId,
  user: SlackId,
  name: Schema.NonEmptyString,
  member: Schema.optional(Schema.NonEmptyString),
});

/** Only the search, reading and send operations used by Bot
 * are exposed. A token never crosses into a tool description or result. */
const search = Schema.Struct({
  action: Schema.Literals(['search', 'people', 'channels']),
  query: Schema.NonEmptyString.check(Schema.isMaxLength(1000)),
  cursor: Schema.optional(Schema.NullOr(Schema.NonEmptyString)),
});
export const messageTime = Schema.String.check(
  Schema.isPattern(/^\d{1,15}\.\d{1,9}$/),
);
/** Slack generates the link for a thread in its own workspace. */
export const ThreadAddress = Schema.Struct({
  channel: SlackId,
  thread: messageTime,
});
export const ThreadLink = Schema.String.check(
  Schema.isPattern(/^https:\/\/[a-z0-9-]+\.slack\.com\/archives\//i),
);
const read = Schema.Struct({
  action: Schema.Literal('read'),
  channel: Schema.String.check(
    Schema.isPattern(/^(?:[CGD][A-Z0-9]+|current)$/),
  ),
  thread: Schema.optional(
    Schema.NullOr(Schema.Union([messageTime, Schema.Literal('current')])),
  ),
  latest: Schema.optional(Schema.NullOr(messageTime)),
  limit: Schema.optional(
    Schema.NullOr(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
    ),
  ),
  cursor: Schema.optional(Schema.NullOr(Schema.NonEmptyString)),
});
const send = Schema.Struct({
  action: Schema.Literal('send'),
  channel: Schema.String.check(Schema.isPattern(/^[CGDUW][A-Z0-9]+$/)),
  thread: Schema.optional(Schema.NullOr(messageTime)),
  message: Schema.NonEmptyString.check(Schema.isMaxLength(4000)),
});
export const FileId = SlackId.check(Schema.isPattern(/^F/));
const image = Schema.Struct({ action: Schema.Literal('image'), file: FileId });
export const SlackInput = Schema.Union([search, read, send, image]);
export const PersonalRequest = Schema.Struct({
  event: Schema.NullOr(Schema.NonEmptyString),
  request: SlackInput,
});

export const SlackText = Schema.Struct({
  text: Schema.String,
  error: Schema.Boolean,
});
/** An attachment travels as bytes, outside the tool's text and return value. */
export const ImageType = Schema.Literals([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
export const SlackOutput = Schema.Struct({
  ...SlackText.fields,
  image: Schema.optional(
    Schema.Struct({
      mimeType: ImageType,
      base64: Schema.NonEmptyString,
    }),
  ),
});
/** The mailbox ID names the local secret. It cannot read a mailbox. */
export const Mailbox = Schema.Struct({
  id: Schema.String.check(Schema.isUUID()),
  ...SlackAccount.fields,
});
/** An answer to a question, a task to open, or the delivery that offered a
 * file (earlier desktops, whose files wait for a click). */
export const ButtonValue = Schema.String.check(
  Schema.isPattern(
    /^(?:(?:open:[a-f0-9]{12}|file:Ev[a-zA-Z0-9]+):)?[a-f0-9]{64}$/,
  ),
);
export const Incoming = Schema.Struct({
  id: Schema.NonEmptyString,
  channel: SlackId.check(Schema.isPattern(/^[CGD]/)),
  thread: messageTime,
  body: Schema.Union([
    Schema.Struct({
      text: Schema.String,
      ts: messageTime,
      channelName: Schema.optional(Schema.NonEmptyString),
      files: Schema.optional(Schema.Array(FileId)),
      url: Schema.optional(ThreadLink),
    }),
    Schema.Struct({ action: ButtonValue }),
  ]),
});
export const Delivery = Schema.Struct({
  bot: SlackId,
  event: Schema.NullOr(Incoming),
});

export const Reply = Schema.Struct({
  id: Schema.NonEmptyString,
  text: Schema.NonEmptyString.check(Schema.isMaxLength(36000)),
  buttons: Schema.optional(
    Schema.Array(
      Schema.Struct({
        label: Schema.NonEmptyString.check(Schema.isMaxLength(75)),
        value: ButtonValue,
      }),
    ).check(Schema.isMaxLength(25)),
  ),
});

export type SlackButton = NonNullable<typeof Reply.Type.buttons>[number];
export const Pair = Schema.Struct({
  code: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  verifier: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
});
export const Read = Schema.Struct({
  ack: Schema.NullOr(Schema.NonEmptyString),
});
