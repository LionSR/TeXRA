/**
 * The Surface: every interaction
 * fact a renderer owns for one view instance and one open session. It is
 * the second of the two records a component reads (`SessionView` is the
 * first) and the only place selection, drafts, expansion and focus
 * live. Components never hold their own copy; they read the
 * record and dispatch a `SurfaceAction`, and the root applies it through
 * `applySurfaceAction`.
 *
 * The signal record holds `Map`s. Webview state crosses `JSON.stringify`,
 * where a `Map` serializes to `{}`, so the persisted form beside it is a
 * schema whose maps are entry arrays, rebuilt into `Map`s at load.
 */
import { HashMap, Schema, Struct } from 'effect';
import {
  isChildRun,
  runViewOf,
  AgentConfigSchema,
  type AgentConfig,
  decodingDefault,
  FileFieldsSchema,
  RunIdSchema,
  isModelOptionAvailable,
  type RunId,
  acceptsFollowUp,
  hasNews,
  needsUser,
  Rejected,
  type SessionListing,
  type SessionView,
  type RunView,
  type RuntimeCommand,
  type StoredMedia,
} from '@texra-ai/worldline/schemas';

import { modelRefOf } from '@texra-ai/llm';
import { DEFAULT_AGENT_MODEL } from '@texra/model/curatedModels';

import type { BridgeError } from './bridgeErrors';
import { UserQuestionEntrySchema } from './userQuestionAnswer';
import { imageChips, renumberImageChips } from '../utils/pastedImageName';
import {
  changedRunIds,
  type CommitOrdinal,
} from '@texra-ai/worldline/transcript';
import type { HostSnapshot } from './hostSnapshot';

/** The fields of a run's config that say what chat it is. */
const CHAT_FIELDS = ['label', 'system', 'tools', 'toolScope'] as const;

/** A chat as a launch names it: its name, system text, tools and tool
 *  scope, as a run's config records them. */
const ChatLaunchSchema = Schema.Struct(
  Struct.pick(AgentConfigSchema.fields, CHAT_FIELDS),
);
export type ChatLaunch = typeof ChatLaunchSchema.Type;

/** The chat a stored run's config describes: what Run again…, a resumed
 *  terminal chat and the conversation the terminal adopts start again. */
export const chatOf = (config: AgentConfig): ChatLaunch =>
  Struct.pick(config, CHAT_FIELDS);

/**
 * The new-task composer's selections, separate from host-derived state:
 * one instruction for the entry agent, which chats. The file lists are what a
 * program's proposal, opened in the form, is edited with.
 */
export const LaunchSurfaceSchema = FileFieldsSchema.mapFields(
  Struct.assign({
    workingDirectory: decodingDefault(Schema.String, ''),
    model: decodingDefault(Schema.String, DEFAULT_AGENT_MODEL),
    /** The coding agent that answers the task in place of TeXRA's own
     *  agent (`HostSnapshot.agents`), on its own model; empty, TeXRA's. */
    agent: decodingDefault(Schema.String, ''),
    /** Last choice per CLI, separate from the native model and its settings. */
    agentModels: decodingDefault(
      Schema.Record(Schema.String, Schema.NonEmptyString),
      {},
    ),
    instruction: decodingDefault(Schema.String, ''),
    /** The skills of the run Run again… opened the form on, which its
     *  launch activates again; a new task clears them. */
    skills: decodingDefault(Schema.Array(Schema.String), []),
    /** The run Run again… opened the form on, as its config records it
     *  ({@link chatOf}), which its launch starts again; null, the entry
     *  agent. A new task clears it. */
    chat: decodingDefault(Schema.NullOr(ChatLaunchSchema), null),
  }),
);
type LaunchSurface = typeof LaunchSurfaceSchema.Type;

/** Each launcher field as an optional field of its decoded value alone:
 *  a field's decoding default would otherwise fill an absent key. */
interface OptionalValueLambda extends Struct.Lambda {
  <S extends Schema.Top>(field: S): Schema.optional<Schema.toType<S>>;
  readonly '~lambda.out': this['~lambda.in'] extends Schema.Top
    ? Schema.optional<Schema.toType<this['~lambda.in']>>
    : never;
}
const optionalValue = Struct.lambda<OptionalValueLambda>((field) =>
  Schema.optional(Schema.toType(field)),
);

/** A change to the launcher, carried by the host's `surface.action`: every
 *  field optional, without the decoding default the full record gives an
 *  absent key, so `{ model }` leaves the agent, the draft and the file
 *  lists as they are. */
export const LaunchPatchSchema = LaunchSurfaceSchema.mapFields(
  Struct.map(optionalValue),
);
type LaunchPatch = typeof LaunchPatchSchema.Type;

/** What a task takes with it from the launcher when it starts. The model,
 *  the agent and the working directory stay as the person last chose them. */
export const CLEARED_LAUNCH: LaunchPatch = Object.freeze({
  instruction: '',
  skills: Object.freeze([]),
  chat: null,
  inputFiles: Object.freeze([]),
  contextFiles: Object.freeze([]),
  mediaFiles: Object.freeze([]),
});

/** A pending agent proposal: the run asking and its request. */
interface ProposalRef {
  readonly runId: RunId;
  readonly requestId: string;
}

/**
 * What the surface shows: the New-task form, a run, or the launch form open
 * on an agent's proposal (a proposal card's Edit), whose Send approves that
 * request with the form's changes.
 */
type Shown =
  | { readonly _tag: 'New' }
  | { readonly _tag: 'Run'; readonly runId: RunId }
  | ({
      readonly _tag: 'Proposal';
      /** The launcher as it was before the proposal filled it, which it is
       *  again once the form closes. */
      readonly replaced: Launcher;
    } & ProposalRef);

const SHOWN_NEW: Shown = Object.freeze({ _tag: 'New' });

const shownOf = (runId: RunId | null): Shown =>
  runId === null ? SHOWN_NEW : { _tag: 'Run', runId };

/** The run the surface shows; null on the New-task form or a proposal. */
export function shownRun(surface: Pick<Surface, 'shown'>): RunId | null {
  return surface.shown._tag === 'Run' ? surface.shown.runId : null;
}

/** A pasted image has a local preview while the host saves its file.
 *  A fork already holds the stored bytes by address. */
type DraftImage =
  | {
      readonly name: string;
      readonly reference: string;
      readonly path: string | null;
      readonly preview: string;
    }
  | (StoredMedia & { readonly reference: string });

/** A message in progress, for one run or in the launcher. A run's draft
 *  persists only its `text`. */
export interface FollowUpDraft {
  readonly text: string;
  /** An image comes with its reference in `text` and goes when that is
   *  deleted, so a draft with an image has text. */
  readonly images: readonly DraftImage[];
  /** A fork can arrive ahead of its listing, even if another run has
   *  since been selected. Only a view at this commit can prune its draft. */
  readonly created?: CommitOrdinal;
}

/** A sent message as a composer takes it back: its text, with a reference to
 *  each attachment it did not mention. */
export function messageDraft(text: string, media: readonly StoredMedia[] = []) {
  // A literal such as [Image #1] can precede the real attachment. Only the
  // attachment identifies its reference in the message.
  const images = media.map((item) => ({
    ...item,
    reference: item.reference ?? `[${item.name}]`,
  }));
  const missing = images
    .map(({ reference }) => reference)
    .filter((reference) => !text.includes(reference));
  return { text: [text, ...missing].filter(Boolean).join(' '), images };
}

export const EMPTY_DRAFT: FollowUpDraft = Object.freeze({
  text: '',
  images: Object.freeze([]),
});

/** The new-task form: its selections, and the images pasted into its
 *  instruction. */
type Launcher = Pick<Surface, 'launch' | 'launchImages'>;

/** The launcher's message, in the shape a follow-up's has. */
export const launchDraft = (launcher: Launcher): FollowUpDraft => ({
  text: launcher.launch.instruction,
  images: launcher.launchImages,
});

/** The launcher's selections as a task takes them: the pasted images that
 *  are stored join its media files. */
export function launchWithImages({
  launch,
  launchImages,
}: Launcher): LaunchSurface {
  const paths = launchImages.flatMap((image) =>
    'path' in image && image.path !== null ? [image.path] : [],
  );
  return paths.length === 0
    ? launch
    : { ...launch, mediaFiles: [...launch.mediaFiles, ...paths] };
}

/** What this surface keeps for one run. */
export interface RunSurface {
  /** The user's expansion choice in the tree, absent until they make one. */
  readonly expanded: boolean | undefined;
  /** Which disclosures in its view are open (its stages, its dispatch
   *  card, its plan), by key: true open, false closed, absent the
   *  disclosure's default. Persisted as `groups`. */
  readonly disclosures: ReadonlyMap<string, boolean>;
  /** The first visit to a top-level run, advanced when an answer or an end
   *  is seen. */
  readonly seen: number | undefined;
  /** The error the runtime answered this surface's last request on the run
   *  with, until the next request on it. Never persisted. */
  readonly rejected: SurfaceRejection | undefined;
  /** What the person points at in the page that fills the conversation, as
   *  the page words it, which their next message says. Never persisted. */
  readonly pointing: string | undefined;
}

type TaskCommand = Extract<RuntimeCommand, { kind: 'run.stop' | 'run.delete' }>;
type RemoveCommand = Extract<RuntimeCommand, { kind: 'followUp.remove' }>;
export type SurfaceCommand =
  | Exclude<RuntimeCommand, TaskCommand | RemoveCommand>
  /** A menu can outlive the task it was rendered for. */
  | (TaskCommand & { readonly createdAt: CommitOrdinal })
  /** The composer takes the message back as `draft` once it has left the
   *  queue; without one, the message is dropped. */
  | (RemoveCommand & { readonly draft?: FollowUpDraft });

/** What a host says when the task a request names has left its view. */
export const SELECTED_TASK_GONE = 'The selected task is no longer available.';

/** Bind a listed task before the request leaves the window. An absent
 *  selection must never become a stop for a future launch under its id. */
export function commandFromView(
  view: SessionView,
  command: SurfaceCommand,
): RuntimeCommand | Rejected {
  if (command.kind === 'followUp.remove')
    return Struct.omit(command, ['draft']);
  if (
    (command.kind !== 'run.stop' && command.kind !== 'run.delete') ||
    command.target
  )
    return command;
  const { createdAt, ...request } = command;
  const { listing, historyId } = view;
  const run = runViewOf(listing, command.runId);
  if (!run || !historyId || createdAt !== run.createdAt)
    return new Rejected({
      reason: SELECTED_TASK_GONE,
    });
  return { ...request, target: { historyId, createdAt: run.createdAt } };
}

/** A draft exists only while it has text or attachments. */
export function runDraft(surface: Surface, runId: RunId): FollowUpDraft {
  return surface.drafts.get(runId) ?? EMPTY_DRAFT;
}

/** The draft `origin` names: the launcher's when null, a run's otherwise. */
export function draftFor(
  surface: Surface,
  origin: RunId | null,
): FollowUpDraft {
  return origin === null ? launchDraft(surface) : runDraft(surface, origin);
}

/** The action that writes `text`, and any pasted `images`, to the draft
 *  `origin` names: the launcher's when null, a run's otherwise. */
export function draftEdit(
  origin: RunId | null,
  text: string,
  images?: readonly DraftImage[],
): SurfaceAction {
  return origin === null
    ? {
        kind: 'launch',
        patch: { instruction: text },
        ...(images && { images }),
      }
    : {
        kind: 'draft',
        runId: origin,
        patch: { text, ...(images && { images }) },
      };
}

/** Use the user's choice. With no choice yet, open the tree when the run
 *  or a descendant needs attention. */
export function runExpanded(
  surface: Pick<Surface, 'runs'>,
  run: RunView,
): boolean {
  return surface.runs.get(run.id)?.expanded ?? needsUser(run);
}

/**
 * A failed request a surface paints. Cancellation is the user's own
 * doing, so it stays quiet and never reaches a surface field.
 */
type SurfaceRejection = Exclude<BridgeError, { _tag: 'Cancelled' }>;

export interface Surface {
  /** Which project this surface is for; the layer key. Never persisted. */
  readonly session: string;
  /** The last failed request from this surface, or a failure one of its
   *  components reports on the same notice (`reportError`). Never persisted. */
  readonly requestError: SurfaceRejection | null;
  /** What the user chose. The terminal keeps its focus within its chat. */
  readonly shown: Shown;
  /** A run the host selected before this surface's view holds it (one its
   *  window just started), and `cursor`, a commit by which the session held
   *  it; the surface keeps showing what it showed meanwhile. `pruneSurface`
   *  shows it once the view holds it, and drops it once the view has
   *  reached `cursor` without it: the run was deleted. Any selection made
   *  first replaces it. Never persisted. */
  readonly arriving: {
    readonly runId: RunId;
    readonly cursor: CommitOrdinal;
  } | null;
  /** Expansion, disclosures, last visit and the last request error. */
  readonly runs: ReadonlyMap<RunId, RunSurface>;
  /** Unsent follow-ups. Only their text is saved. */
  readonly drafts: ReadonlyMap<RunId, FollowUpDraft>;
  /** Foreground polish operations, keyed by stream id or `launch`. Never persisted. */
  readonly polishing: ReadonlySet<string>;
  /** Streams awaiting a follow-up's acceptance, and `launch` while the
   *  launcher's task awaits its own. Never persisted. */
  readonly sending: ReadonlySet<RunId | 'launch'>;
  /** Runs whose delete is in flight. Never persisted. */
  readonly deleting: ReadonlySet<RunId>;
  readonly launch: LaunchSurface;
  /** Images pasted into the launcher's instruction. A stored one persists
   *  among the launch's media files. */
  readonly launchImages: readonly DraftImage[];
  /** Each request card's unsent answer, under its request id. */
  readonly requestDrafts: ReadonlyMap<string, RequestDraft>;
  readonly drawerOpen: boolean;
  /** The drawer's filter. Never persisted. */
  readonly search: string;
}

function entries<K extends Schema.Top, V extends Schema.Top>(key: K, value: V) {
  return decodingDefault(Schema.Array(Schema.Tuple([key, value])), []);
}

/**
 * What a person has entered on a request card and not sent: the decline
 * note (open while present) and each question's picks and typed answer.
 * It outlives the
 * card element, so switching runs and back keeps it; sending the card's
 * decision clears it.
 */
const RequestDraftSchema = Schema.Struct({
  note: Schema.optionalKey(Schema.String),
  answers: Schema.optionalKey(Schema.Array(UserQuestionEntrySchema)),
});
/** A request card's unsent answer. */
export type RequestDraft = typeof RequestDraftSchema.Type;

/**
 * The persisted form: interaction state only, per view and session. A
 * missing field takes its default before validation (`withDecodingDefault`);
 * a corrupt field fails the parse loudly rather than becoming a silent
 * default — `readState` warns with the failing key and resets that
 * session's whole record to these defaults.
 */
export const PersistedSurfaceSchema = Schema.Struct({
  selected: decodingDefault(Schema.NullOr(RunIdSchema), null),
  launch: decodingDefault(LaunchSurfaceSchema, {}),
  runs: entries(
    RunIdSchema,
    Schema.Struct({
      /** Text only; image bytes are not persisted. */
      draft: decodingDefault(Schema.String, ''),
    }),
  ),
  requestDrafts: entries(Schema.String, RequestDraftSchema),
  drawerOpen: decodingDefault(Schema.Boolean, false),
});
type PersistedSurface = typeof PersistedSurfaceSchema.Type;

/** Visit history grows independently of the few drafts being edited. */
export const RunControlsSchema = Schema.Struct({
  runs: entries(
    RunIdSchema,
    Schema.Struct({
      expanded: Schema.optional(Schema.Boolean),
      groups: entries(Schema.String, Schema.Boolean),
      seen: Schema.optional(Schema.Number),
    }),
  ),
});

export function emptySurface(session: string): Surface {
  return loadSurface(
    session,
    Schema.decodeUnknownSync(PersistedSurfaceSchema)({}),
    { runs: [] },
  );
}

/** The signal record from its persisted form: entry arrays back into Maps. */
export function loadSurface(
  session: string,
  persisted: PersistedSurface,
  controls: typeof RunControlsSchema.Type,
): Surface {
  const runs = new Map<RunId, RunSurface>();
  const drafts = new Map<RunId, FollowUpDraft>();
  for (const [id, run] of controls.runs) {
    runs.set(id, {
      expanded: run.expanded,
      disclosures: new Map(run.groups),
      seen: run.seen,
      rejected: undefined,
      pointing: undefined,
    });
  }
  for (const [id, run] of persisted.runs) {
    if (run.draft) drafts.set(id, { ...EMPTY_DRAFT, text: run.draft });
  }
  return {
    session,
    requestError: null,
    shown: shownOf(persisted.selected),
    arriving: null,
    runs,
    drafts,
    polishing: new Set(),
    sending: new Set(),
    deleting: new Set(),
    launch: persisted.launch,
    launchImages: [],
    requestDrafts: new Map(persisted.requestDrafts),
    drawerOpen: persisted.drawerOpen,
    search: '',
  };
}

/** The persisted form of a surface: interaction state only, Maps as entries.
 *  A proposal's form is not restored: it persists as the New-task form it
 *  replaced. */
export function persistSurface(surface: Surface): PersistedSurface {
  const runs: Array<PersistedSurface['runs'][number]> = [];
  for (const [id, draft] of surface.drafts) {
    if (draft.text) runs.push([id, { draft: draft.text }]);
  }
  return {
    selected: shownRun(surface),
    launch: launchWithImages(launcherBehind(surface)),
    runs,
    requestDrafts: [...surface.requestDrafts],
    drawerOpen: surface.drawerOpen,
  };
}

/** The person's own launcher, also while a proposal fills the form. */
function launcherBehind({ shown, launch, launchImages }: Surface): Launcher {
  return shown._tag === 'Proposal' ? shown.replaced : { launch, launchImages };
}

/** `surface` with the person's own launcher as `launcher`. */
function withLauncherBehind(surface: Surface, launcher: Launcher): Surface {
  return surface.shown._tag === 'Proposal'
    ? { ...surface, shown: { ...surface.shown, replaced: launcher } }
    : { ...surface, ...launcher };
}

/** The launcher after `launched` started from it: cleared, unless the person
 *  has written another task since (a pasted image is part of its text). A
 *  file attached since stays. */
export function clearLaunched(
  surface: Surface,
  launched: Pick<LaunchSurface, 'instruction' | 'mediaFiles'>,
): Surface {
  const { launch } = launcherBehind(surface);
  if (launch.instruction !== launched.instruction) return surface;
  const mediaFiles = launch.mediaFiles.filter(
    (path) => !launched.mediaFiles.includes(path),
  );
  return withLauncherBehind(surface, {
    launch: { ...launch, ...CLEARED_LAUNCH, mediaFiles },
    launchImages: [],
  });
}

/** `surface` showing `shown`. What a proposal put into the launcher leaves
 *  with it. */
function show(surface: Surface, shown: Shown): Surface {
  const { launch, launchImages } = launcherBehind(surface);
  return { ...surface, launch, launchImages, shown };
}

function retainedRuns<T extends RunSurface | FollowUpDraft>(
  records: ReadonlyMap<RunId, T>,
  view: SessionView,
): ReadonlyMap<RunId, T> {
  let retained: Map<RunId, T> | undefined;
  for (const [id, record] of records) {
    if (HashMap.has(view.listing.runs, id)) continue;
    if (
      'created' in record &&
      record.created !== undefined &&
      view.cursor < record.created
    )
      continue;
    retained ??= new Map(records);
    retained.delete(id);
  }
  return retained ?? records;
}

/** Remove controls for runs that disappeared since `checkedAt`, the view
 * that last validated this control map. Drafts can also expire when the
 * cursor passes a pending fork, even without a membership change. */
export function pruneSurface(
  current: Surface,
  view: SessionView,
  checkedAt: SessionView | undefined,
): Surface {
  let surface = current;
  const { arriving } = current;
  if (arriving !== null && HashMap.has(view.listing.runs, arriving.runId)) {
    surface = applySurfaceAction(current, {
      kind: 'select',
      runId: arriving.runId,
    });
  } else if (arriving !== null && view.cursor >= arriving.cursor) {
    // The view has passed the commit that held the run: it was deleted.
    surface = { ...current, arriving: null };
  }
  const runs =
    changedRunIds(checkedAt?.listing, view.listing) === undefined
      ? retainedRuns(surface.runs, view)
      : surface.runs;
  const drafts = retainedRuns(surface.drafts, view);
  const { shown } = surface;
  let next: Shown = shown;
  if (shown._tag === 'Proposal') {
    // The form closes once the request is no longer pending.
    if (
      !view.listing.requests.some(
        (request) =>
          request.runId === shown.runId &&
          request.requestId === shown.requestId,
      )
    )
      next = SHOWN_NEW;
  } else if (
    shown._tag === 'Run' &&
    !HashMap.has(view.listing.runs, shown.runId)
  ) {
    next = shownOf(view.listing.order.at(0) ?? null);
  }
  if (next === shown && runs === surface.runs && drafts === surface.drafts)
    return surface;
  return { ...(next === shown ? surface : show(surface, next)), runs, drafts };
}

/**
 * Whether the form is launching the Bot's next task, whose model is the Bot's
 * own: a model picked there is saved for the Bot, and the saved one fills the
 * form. A chat, a named agent and a proposal keep their own model.
 */
export const launchesBot = ({ launch, shown }: Surface): boolean =>
  !launch.chat && !launch.agent && shown._tag !== 'Proposal';

/**
 * The launcher's selections against the host's catalogs: a model the
 * catalog no longer enables moves to the first available one (the first
 * enabled one when none is), and a working directory that is no longer an
 * open root clears to the default. A model the catalog still enables stays
 * chosen while it is unavailable (an unreadable key store, a missing
 * key): the picker shows why, and a launch fails with that
 * reason rather than running a model the user did not pick. Returns the
 * same record when both hold.
 */
export function reconcileLaunch(surface: Surface, host: HostSnapshot): Surface {
  const { launch } = surface;
  const patch: { model?: string; workingDirectory?: string } = {};
  // A saved effort or mode on an enabled model stays (Run again… fills the
  // run's own), and so does a proposal's model while the form is open on it:
  // the asking run's model access decides it, not the picker.
  const ref = modelRefOf(launch.model);
  const current = host.modelOptions.find(
    (option) => option.value === launch.model || option.value === ref,
  );
  if (surface.shown._tag !== 'Proposal') {
    if (host.botModel && launchesBot(surface)) {
      if (launch.model !== host.botModel) patch.model = host.botModel;
    } else if (current === undefined) {
      const next =
        host.modelOptions.find(isModelOptionAvailable) ?? host.modelOptions[0];
      if (next) patch.model = next.value;
    }
  }
  if (
    launch.workingDirectory !== '' &&
    !host.workspaceRoots.some((root) => root.value === launch.workingDirectory)
  ) {
    patch.workingDirectory = '';
  }
  if (Object.keys(patch).length === 0) return surface;
  return { ...surface, launch: { ...launch, ...patch } };
}

/**
 * Whether a message can be sent, to `run` or, with none, as a new task: the
 * one rule the composer's Send button and the host's Run Task shortcut both
 * read. A run must take a follow-up at all (`acceptsFollowUp`, which also
 * decides whether its composer shows), and every pasted image must already
 * be stored by the host. The draft must have text, which an attached image
 * always brings, except to approve a `program`, which decides itself what it
 * needs.
 */
export function canSend(
  run: RunView | null,
  draft: FollowUpDraft,
  program = false,
): boolean {
  if (run && !acceptsFollowUp(run)) return false;
  if (draft.images.some((image) => 'path' in image && image.path === null))
    return false;
  return program || draft.text.trim() !== '';
}

/** `draft` with `added` after its own text. The added images take numbers
 *  the draft does not use. */
export function appendDraft(
  draft: FollowUpDraft,
  added: FollowUpDraft,
): FollowUpDraft {
  const { images, rewrite } = renumberImageChips(
    added.text,
    added.images,
    imageChips(draft.text),
  );
  return {
    ...draft,
    text: [draft.text, rewrite(added.text)].filter(Boolean).join('\n\n'),
    images: [...draft.images, ...images],
  };
}

/** Change the pasted image `name` in the message that holds it now, which
 *  may no longer be the one it was pasted into. Null takes it out, with its
 *  reference in the text. */
export function updatePastedImage(
  surface: Surface,
  name: string,
  change: { readonly preview: string } | { readonly path: string } | null,
): Surface {
  const updated = (draft: FollowUpDraft): FollowUpDraft | undefined => {
    const image = draft.images.find(
      (candidate) => 'path' in candidate && candidate.name === name,
    );
    if (!image) return undefined;
    return change === null
      ? {
          ...draft,
          text: draft.text.replaceAll(image.reference, ''),
          images: draft.images.filter((other) => other !== image),
        }
      : {
          ...draft,
          images: draft.images.map((other) =>
            other === image ? { ...image, ...change } : other,
          ),
        };
  };
  const launcher = (from: Launcher): Launcher | undefined => {
    const draft = updated(launchDraft(from));
    return (
      draft && {
        launch: { ...from.launch, instruction: draft.text },
        launchImages: draft.images,
      }
    );
  };
  const launch = launcher(surface);
  if (launch) return { ...surface, ...launch };
  const behind = launcher(launcherBehind(surface));
  if (behind) return withLauncherBehind(surface, behind);
  for (const [runId, draft] of surface.drafts) {
    const patch = updated(draft);
    if (patch)
      return applySurfaceAction(surface, { kind: 'draft', runId, patch });
  }
  return surface;
}

/**
 * Every change a component may ask of the surface. The root applies it;
 * a component never mutates the record. `selectNew` and `select` are also
 * host-initiated cases of `surface.action`, and `selectOnArrival` is the
 * host's alone.
 */
export type SurfaceAction =
  | {
      readonly kind: 'select';
      readonly runId: RunId | null;
      /** A link in a transcript names the original run even if its id is reused. */
      readonly target?: TaskCommand['target'];
    }
  /** Select a run once the view holds it (`Surface.arriving`). */
  | {
      readonly kind: 'selectOnArrival';
      readonly runId: RunId;
      readonly cursor: CommitOrdinal;
      readonly draft?: FollowUpDraft;
    }
  | { readonly kind: 'selectNew' }
  | { readonly kind: 'dismissRequestError' }
  /** A failure in the component itself, before any request went out (a
   *  pasted image it could not read), shown on the request notice. */
  | { readonly kind: 'reportError'; readonly reason: string }
  | { readonly kind: 'drawer'; readonly open: boolean }
  | { readonly kind: 'search'; readonly value: string }
  | {
      readonly kind: 'draft';
      readonly runId: RunId;
      readonly patch: Partial<FollowUpDraft>;
    }
  | {
      readonly kind: 'launch';
      readonly patch: LaunchPatch;
      readonly images?: readonly DraftImage[];
    }
  /** A proposal card's Edit: the launch form opens on the proposal, filled
   *  with what it would launch. */
  | {
      readonly kind: 'editProposal';
      readonly proposal: ProposalRef;
      readonly patch: LaunchPatch;
    }
  | {
      readonly kind: 'requestDraft';
      readonly key: string;
      readonly draft: RequestDraft | null;
    }
  | {
      readonly kind: 'expand';
      readonly runId: RunId;
      readonly expanded: boolean;
    }
  | {
      readonly kind: 'group';
      readonly runId: RunId;
      readonly key: string;
      readonly expanded: boolean;
    }
  | { readonly kind: 'seen'; readonly view: SessionListing };

function withEntry<K, V>(map: ReadonlyMap<K, V>, key: K, value: V | null) {
  const next = new Map(map);
  if (value === null) next.delete(key);
  else next.set(key, value);
  return next;
}

/** `surface` with `runId`'s record changed by `change`. */
export function updateRun(
  surface: Surface,
  runId: RunId,
  change: (run: RunSurface) => RunSurface,
): Surface {
  const run = surface.runs.get(runId) ?? {
    expanded: undefined,
    disclosures: new Map(),
    seen: undefined,
    rejected: undefined,
    pointing: undefined,
  };
  return { ...surface, runs: withEntry(surface.runs, runId, change(run)) };
}

/**
 * Whether a top-level run answered or ended ({@link hasNews}) after this
 * surface last showed it. A
 * run it never recorded was never shown here (it predates the record, or
 * another host launched it), so it is not news either.
 */
export function isRunUnseen(
  surface: Pick<Surface, 'runs'>,
  run: RunView,
): boolean {
  if (isChildRun(run) || !hasNews(run)) return false;
  const seen = surface.runs.get(run.id)?.seen;
  return seen !== undefined && seen < run.lastTimestamp;
}

export function applySurfaceAction(
  surface: Surface,
  action: SurfaceAction,
): Surface {
  switch (action.kind) {
    case 'dismissRequestError':
      return { ...surface, requestError: null };
    case 'reportError':
      return {
        ...surface,
        requestError: new Rejected({ reason: action.reason }),
      };
    case 'select':
      return {
        ...show(surface, shownOf(action.runId)),
        arriving: null,
        drawerOpen: false,
      };
    case 'selectOnArrival':
      return {
        ...surface,
        arriving: { runId: action.runId, cursor: action.cursor },
        drafts: action.draft
          ? withEntry(surface.drafts, action.runId, {
              ...action.draft,
              created: action.cursor,
            })
          : surface.drafts,
      };
    case 'selectNew': {
      const next = show(surface, SHOWN_NEW);
      return {
        ...next,
        arriving: null,
        drawerOpen: false,
        requestError: null,
        launch: { ...next.launch, ...CLEARED_LAUNCH },
        launchImages: [],
      };
    }
    case 'editProposal':
      return {
        ...surface,
        shown: {
          _tag: 'Proposal',
          ...action.proposal,
          replaced: launcherBehind(surface),
        },
        arriving: null,
        drawerOpen: false,
        requestError: null,
        launch: { ...surface.launch, ...action.patch },
        launchImages: [],
      };
    case 'drawer':
      return { ...surface, drawerOpen: action.open };
    case 'search':
      return { ...surface, search: action.value };
    case 'draft': {
      const draft = { ...runDraft(surface, action.runId), ...action.patch };
      const empty = draft.text === '' && draft.images.length === 0;
      return {
        ...surface,
        drafts: withEntry(surface.drafts, action.runId, empty ? null : draft),
      };
    }
    case 'launch':
      return {
        ...surface,
        launch: { ...surface.launch, ...action.patch },
        launchImages: action.images ?? surface.launchImages,
      };
    case 'requestDraft':
      return {
        ...surface,
        requestDrafts: withEntry(
          surface.requestDrafts,
          action.key,
          action.draft,
        ),
      };
    case 'expand':
      return updateRun(surface, action.runId, (run) => ({
        ...run,
        expanded: action.expanded,
      }));
    case 'group':
      return updateRun(surface, action.runId, (run) => ({
        ...run,
        disclosures: withEntry(run.disclosures, action.key, action.expanded),
      }));
    case 'seen': {
      const shown = shownRun(surface);
      const run = runViewOf(action.view, shown);
      if (!run || isChildRun(run)) return surface;
      // Remember the first visit so a later offscreen finish counts. Live
      // progress between visits has no badge and needs no persisted write.
      if (
        surface.runs.get(run.id)?.seen !== undefined &&
        !isRunUnseen(surface, run)
      )
        return surface;
      return updateRun(surface, run.id, (record) => ({
        ...record,
        seen: run.lastTimestamp,
      }));
    }
  }
}
