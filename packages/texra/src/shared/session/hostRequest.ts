/**
 * `host.request`: a capability the host performs on the surface's behalf,
 * over the process services and the verbs the host binds (`GuiWindowHost`).
 * Components dispatch one case as the detail of a `host-request` event
 * (`uiEvents.ts`); the root sends it as the session channel's `host.request`
 * call (`sessionFrames.ts`), which the window's body (`openGuiWindow`)
 * answers.
 *
 * Only the cases the shell components dispatch are declared; each new
 * component adds its case here with its first dispatch.
 */
import { Schema, Struct } from 'effect';
import { ReasoningEffortSchema } from '@texra-ai/llm';

import {
  APPROVAL_BYPASS_KINDS,
  DiffHunkSchema,
  SUBSCRIPTION_AUTH_PROVIDERS,
  RunIdSchema,
  SelectedRunSchema,
  StoredMediaSchema,
  PositiveIntSchema,
} from '@texra-ai/worldline/schemas';
import { DocumentFileTypeSchema } from '@texra/shared/launcher/fileTypes';
import { SettingsTargetSchema } from '@texra/shared/settingsView/settingsTarget';

import { PageReportSchema } from './livePage';
import { LaunchSurfaceSchema } from './surface';

const GettingStartedActionSchema = Schema.Literals([
  'cloneOverleaf',
  'downloadArxiv',
]);
export type GettingStartedAction = typeof GettingStartedActionSchema.Type;

const runScoped = { runId: RunIdSchema };

export const HostCommandSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('agentModels'),
    offerId: Schema.NonEmptyString,
  }),
  Schema.Struct({
    kind: Schema.Literal('openFile'),
    path: Schema.NonEmptyString,
    /** The run that named the file: a relative path is from the directory
     *  its calls run in. Absent for a path from the project folder. */
    runId: Schema.optional(RunIdSchema),
    line: Schema.optional(PositiveIntSchema),
  }),
  /** Show what finished edits changed in a file, in the host's diff view:
   *  the hunks of each edit, oldest first. One edit is that edit's diff;
   *  a turn's edits to the file are everything the turn changed in it. */
  Schema.Struct({
    kind: Schema.Literal('showEdit'),
    ...runScoped,
    path: Schema.NonEmptyString,
    edits: Schema.Array(Schema.Array(DiffHunkSchema)),
  }),
  Schema.Struct({
    kind: Schema.Literal('openLabel'),
    ...runScoped,
    label: Schema.String,
  }),
  Schema.Struct({ kind: Schema.Literal('openRunStorage'), ...runScoped }),
  Schema.Struct({ kind: Schema.Literal('exportTranscript'), ...runScoped }),
  /** Read the original answer when opening a delivered job in place. */
  Schema.Struct({
    kind: Schema.Literal('readJobResult'),
    run: SelectedRunSchema,
  }),
  /** The opening of a task's newest answer, for a list of tasks. */
  Schema.Struct({
    kind: Schema.Literal('readLatestReply'),
    run: SelectedRunSchema,
  }),
  /** Continue a finished run on the session that holds it. */
  Schema.Struct({ kind: Schema.Literal('resume'), ...runScoped }),
  /** The launch form, opened on a finished run's setup (Run again…). */
  Schema.Struct({ kind: Schema.Literal('runAgain'), ...runScoped }),
  /**
   * Fork: a new task holding this conversation up to its latest finished
   * point, continued and shown; with `from` (Fork from here), up to `at`,
   * and the message it was cut before (`draft`) waits in its composer, with
   * the media it attached (`media`, by address).
   */
  Schema.Struct({
    kind: Schema.Literal('fork'),
    ...runScoped,
    from: Schema.optional(
      Schema.Struct({
        at: PositiveIntSchema,
        draft: Schema.String,
        media: Schema.Array(StoredMediaSchema),
      }),
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal('record'),
    action: Schema.Union([
      Schema.Struct({
        kind: Schema.Literal('start'),
        target: Schema.Union([RunIdSchema, Schema.Literal('launch')]),
      }),
      Schema.Struct({ kind: Schema.Literal('stop') }),
    ]),
  }),
  Schema.Struct({ kind: Schema.Literal('popOut') }),
  Schema.Struct({ kind: Schema.Literal('popBack') }),
  /** Read the plans' quotas again; `force` asks each plan's endpoint
   *  instead of taking an answer still fresh. */
  Schema.Struct({
    kind: Schema.Literal('refreshUsage'),
    force: Schema.Boolean,
  }),
  /** One model for Bot. An open conversation uses the pick now. */
  Schema.Struct({
    kind: Schema.Literal('setBotModel'),
    model: Schema.NonEmptyString,
    runId: Schema.optional(RunIdSchema),
  }),
  /** Remember `level` as a model's reasoning level: every later run on the
   *  model starts at it, until another is picked. */
  Schema.Struct({
    kind: Schema.Literal('setReasoningLevel'),
    model: Schema.NonEmptyString,
    level: ReasoningEffortSchema,
  }),
  /** Settings at a target, or where it last was when `target` is absent
   *  (the header's gear). */
  Schema.Struct({
    kind: Schema.Literal('openSettings'),
    target: Schema.optional(SettingsTargetSchema),
  }),
  /** The launcher's pickers: `fileType` chooses the dialog and names the
   *  `Surface.launch` field the paths return to. */
  Schema.Struct({
    kind: Schema.Literal('pickFiles'),
    fileType: DocumentFileTypeSchema,
  }),
  /** The editor's open files into a launcher field. */
  Schema.Struct({
    kind: Schema.Literal('addOpenedFiles'),
    fileType: DocumentFileTypeSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('attachDroppedFiles'),
    paths: Schema.Array(Schema.String),
    fileType: DocumentFileTypeSchema,
  }),
  /** The launcher's Send: the surface's selections, the composer's
   *  instruction among them; the host validates them and runs. */
  Schema.Struct({
    kind: Schema.Literal('launch'),
    // The form starts chats only; it shows its file lists only while open
    // on a program's proposal, so a launch carries none of them.
    launch: LaunchSurfaceSchema.mapFields(
      Struct.omit(['inputFiles', 'contextFiles']),
    ),
  }),
  /** With `runId`, that run's model rewrites the draft over its conversation
   *  (`run.rewriteDraft`); without, the helper model corrects the text alone. */
  Schema.Struct({
    kind: Schema.Literal('polish'),
    text: Schema.NonEmptyString,
    runId: Schema.optional(RunIdSchema),
  }),
  /** A pasted image, stored host-side; the outcome names the file the
   *  follow-up's `media` then carries. */
  Schema.Struct({
    kind: Schema.Literal('savePastedImage'),
    fileName: Schema.NonEmptyString,
    base64: Schema.NonEmptyString,
  }),
  /** File I/O on the session's workspace, except a picture of a run that
   *  works elsewhere: for the desktop editor pane a
   *  directory's entries, a file's contents, or a write; for a message that
   *  names a picture by its path, the picture; for a live view, a file's
   *  bytes. */
  Schema.Struct({
    kind: Schema.Literal('workspaceFile'),
    action: Schema.Union([
      Schema.Struct({ kind: Schema.Literal('list'), directory: Schema.String }),
      Schema.Struct({ kind: Schema.Literal('read'), path: Schema.String }),
      Schema.Struct({
        kind: Schema.Literal('readImage'),
        path: Schema.String,
        /** The run whose message names the picture, as `openFile` has it. */
        runId: Schema.optional(RunIdSchema),
      }),
      Schema.Struct({ kind: Schema.Literal('readData'), path: Schema.String }),
      Schema.Struct({
        kind: Schema.Literal('write'),
        path: Schema.String,
        contents: Schema.String,
        /** What the editor last read from the file: the write lands only
         *  while the file still holds it (else `changedOnDisk`). Null
         *  overwrites whatever is there. */
        base: Schema.NullOr(Schema.String),
      }),
    ]),
  }),
  /** The page a `drawPage` action asked this surface to draw. */
  Schema.Struct({
    kind: Schema.Literal('pageDrawn'),
    id: Schema.String,
    report: PageReportSchema,
  }),
  /** A sent message's stored media, read by content address. */
  Schema.Struct({
    kind: Schema.Literal('readMedia'),
    media: StoredMediaSchema,
  }),
  /** A tool-edit prompt's verbs over the preview the host staged: the
   *  approval applies the proposed file as the user left it, so the host
   *  reads the edit back and sends the `request.decide` itself; the others
   *  open editors and leave the approval pending. A reject reads nothing off
   *  the preview, so it is a plain `request.decide` on every host. `grant`
   *  is an approval's session bypass, sent with its `request.decide`. */
  Schema.Struct({
    kind: Schema.Literal('toolEdit'),
    requestId: Schema.NonEmptyString,
    action: Schema.Literals([
      'approve',
      'openDiff',
      'previewProposed',
      'showLatexdiff',
    ]),
    grant: Schema.optional(Schema.Literals(APPROVAL_BYPASS_KINDS)),
  }),
  // The New-task state's banners and the welcome page (host-owned state,
  // HostSnapshot.banners, .onboarding, .setup and .foundProjects).
  Schema.Struct({ kind: Schema.Literal('recheckDependencies') }),
  Schema.Struct({ kind: Schema.Literal('openInstallGuide') }),
  Schema.Struct({
    kind: Schema.Literal('dismissBanner'),
    banner: Schema.Literals(['gettingStarted', 'dependency']),
  }),
  Schema.Struct({
    kind: Schema.Literal('gettingStarted'),
    action: GettingStartedActionSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('signInSubscription'),
    provider: Schema.Literals(SUBSCRIPTION_AUTH_PROVIDERS),
  }),
  Schema.Struct({
    kind: Schema.Literal('onboarding'),
    action: Schema.Literals([
      'setApiKey',
      'skip',
      'runSetup',
      'skipSetup',
      'findProjects',
    ]),
  }),
  /** Open folders the project finder found (`HostSnapshot.foundProjects`). */
  Schema.Struct({
    kind: Schema.Literal('openFoundProjects'),
    paths: Schema.NonEmptyArray(Schema.NonEmptyString),
  }),
]);
export type HostCommand = typeof HostCommandSchema.Type;
