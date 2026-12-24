/**
 * One tool projection for every host. The open call retains its input
 * sections while its output, status and run labels continue to change.
 */
import { Predicate } from 'effect';
import {
  EXECUTIONS_TOOL_NAME,
  TOOL_CALL_STATUS,
  type DiffHunk,
  type LineChanges,
  type ProposalFileGroup,
  type ToolCallLog,
  type ToolCallStatus,
} from '@shared/schemas';
import {
  asString,
  BASH_TOOL_DEFAULT_TIMEOUT_MS,
  EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS,
  executionsWaitTimeoutSeconds,
  toolCallOutput,
  toolCallTexts,
} from '@shared/toolUse';
import {
  executionsSubagentSummary,
  type RunLookup,
  type SentMessage,
} from '@shared/tools/executionsDisplay';
import {
  displayToolName,
  isMcpToolName,
  normalizeToolName,
} from '@shared/tools/toolDisplayName';
import { deriveToolInputPreview } from '@shared/tools/toolInputPreview';
import { toolDisplayKind, type ToolDisplayKind } from '@shared/tools/toolKind';
import { collapseWhitespace } from '@utils/text/stringUtils';

import {
  dispatchSections,
  type SectionsOutput,
  inputSections,
} from './toolRowSections';
import {
  CUT_BY_RUN_END_NOTE,
  type ToolRow,
  type TranscriptRowBase,
} from './transcriptRow';
import {
  transcriptText,
  type PayloadLanguage,
  type TranscriptText,
} from './transcriptText';

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

/** One file row inside a {@link ToolFileListSection}. */
export interface ToolSectionFile {
  readonly path: string;
  /** Parenthetical qualifier for this file alone — a patch's change kind
   *  (`add`/`update`/`delete`), for instance. */
  readonly note?: string;
  readonly lineChanges?: LineChanges;
}

/** Which path vocabulary a {@link ToolFileSection} names. */
export type ToolFileNamespace = 'workspace' | 'run';

/** What every tool-row section carries. */
export interface ToolSectionBase {
  /** Display prefix (`Files:`, `Instruction:`); empty for an unlabeled body. */
  readonly label: string;
}

/** A section of plain text. */
export interface ToolTextSection extends ToolSectionBase {
  readonly kind: 'text';
  readonly text: TranscriptText;
}

/** A section of code or a serialized payload, with its language. */
export interface ToolCodeSection extends ToolSectionBase {
  readonly kind: 'code';
  readonly text: TranscriptText;
  /** Highlighting hint: a language id, or the serializer that produced it. */
  readonly language: string | PayloadLanguage;
}

/** A section naming one identifier (an agent, a model, a command). */
export interface ToolIdentifierSection extends ToolSectionBase {
  readonly kind: 'identifier';
  readonly value: string;
  /** Parenthetical qualifier, e.g. the model an agent runs on. */
  readonly note?: string;
}

/** A section naming one file, optionally a line range of it. */
export interface ToolFileSection extends ToolSectionBase {
  readonly kind: 'file';
  readonly path: string;
  readonly startLine?: number;
  readonly endLine?: number;
  readonly namespace: ToolFileNamespace;
  /** What the call changed in this file, when its result records it
   *  (`EditRecordSchema.hunks`): what a host opens as the edit's diff. */
  readonly hunks?: readonly DiffHunk[];
}

/** A section of files in labeled groups (a proposal's input, context and
 *  media files). */
export interface ToolFileGroupsSection extends ToolSectionBase {
  readonly kind: 'fileGroups';
  readonly groups: readonly ProposalFileGroup[];
}

/** A section listing files, each with its note and line changes. */
export interface ToolFileListSection extends ToolSectionBase {
  readonly kind: 'fileList';
  readonly files: readonly ToolSectionFile[];
}

/** A section showing one hunk's old and new text. */
export interface ToolDiffSection extends ToolSectionBase {
  readonly kind: 'diff';
  readonly oldText: string;
  readonly newText: string;
  /** Painter label for this hunk when no real file section can represent it. */
  readonly fileLabel?: string;
}

/** A section of short badges. */
export interface ToolBadgesSection extends ToolSectionBase {
  readonly kind: 'badges';
  readonly badges: readonly string[];
}

/** A section stating a status: running, finished or failed. A plugin
 *  reporting another agent's work states it in this one vocabulary. */
export interface ToolStatusSection extends ToolSectionBase {
  readonly kind: 'status';
  readonly status: ToolCallStatus;
}

/** One section of a tool row's body, by its `kind`. */
export type ToolSection =
  | ToolTextSection
  | ToolCodeSection
  | ToolIdentifierSection
  | ToolFileSection
  | ToolFileGroupsSection
  | ToolFileListSection
  | ToolDiffSection
  | ToolBadgesSection
  | ToolStatusSection;

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/**
 * A call's output as the generic output block carries it: shown; absent;
 * withheld, because the row says it only in another form (the header cut to
 * its width, a file link, an edit's diff, a sent message), keeping its untruncated text for a
 * full transcript to print; or repeated, because the row already paints that
 * text in full elsewhere (its error, the sections that hold it, the bare
 * `written` its file link implies).
 */
export type ToolRowOutput =
  | { readonly kind: 'shown'; readonly text: TranscriptText }
  | { readonly kind: 'empty' }
  | { readonly kind: 'withheld'; readonly text: TranscriptText }
  | { readonly kind: 'repeated' };

/**
 * How a tool row's call stands: its call's own status, or `interrupted` for
 * a call still open on a run nobody drives (its process died). Nothing works
 * on such a call until the run resumes and issues it again, so no host
 * shows it as running.
 */
export type ToolRowStatus = ToolCallStatus | 'interrupted';

/** What a host paints for one tool call: its header, its sections, its
 *  output and its status. */
export interface ToolRowModel {
  /** Tool name as a user reads it (`MCP fs/read`, `Multi-agent workflow`). */
  readonly headerLabel: string;
  /** Untruncated single-line "what is this call doing" text; `''` when the
   *  call says nothing beyond its name. Hosts cut it to their own width. */
  readonly headerPreview: string;
  /** The display treatment the tool's name selects; absent for a tool with
   *  the generic one. A `bash` call's output is terminal text. */
  readonly kind?: ToolDisplayKind;
  /** The row draws the call's change as an old/new diff: an `edit`-kind
   *  call, or an edit tool a delegated agent or a provider names its own
   *  way, whose input the diff could be read from. */
  readonly isEdit: boolean;
  readonly sections: readonly ToolSection[];
  readonly output: ToolRowOutput;
  /** The message the call sent another run (`executions` `send`). */
  readonly sent?: SentMessage;
  /** Untruncated error text, or the note of a call the run's end cut
   *  short (`ToolRow.cutByRunEnd`). Named `preview` because hosts cut it. */
  readonly errorPreview?: TranscriptText;
  /** The instruction a user typed when rejecting or redirecting the call:
   *  present exactly when the card reads as the user's feedback. */
  readonly userInstruction?: TranscriptText;
  /** A completed shell or MCP call that printed nothing: "it ran and printed
   *  nothing" is a result for a call whose output is the point. */
  readonly showsNoOutputMarker: boolean;
  readonly status: ToolRowStatus;
  /** The limit a running call is stopped at, the one its tool enforces;
   *  absent once it finished or was interrupted, and on a call with no
   *  limit. */
  readonly timeoutMs?: number;
  /** The exit status a failed call reported. A successful call's says
   *  nothing its status does not, so it carries none. */
  readonly exitCode?: number;
}

interface ToolRowModelContext {
  /** The session's runs by id, for the `executions` header summary. */
  readonly lookupRun?: RunLookup;
  /** Nobody drives the call's run: an open call reads as `interrupted`. */
  readonly interrupted?: boolean;
}

/** Entire output of a `write`-kind tool that wrote a file and said so. */
export const TRIVIAL_WRITE_OUTPUT = 'written';

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

/** Cut a header summary at the point it starts quoting streamed output, so a
 *  tool that folds stdout into its summary does not push the actual summary
 *  off the row. No length cut — that belongs to the painter. */
function headerSummaryText(summary: string): string {
  const marker = summary.search(/\s<(?:stdout|stderr)>/i);
  return collapseWhitespace(marker < 0 ? summary : summary.slice(0, marker));
}

// ---------------------------------------------------------------------------
// Output suppression — the one ruleset
// ---------------------------------------------------------------------------

type OutputComparison = 'header' | 'error' | 'confirmation';

/** The live output and the comparisons no suffix can change. If only
 * whitespace has arrived, any nonblank fragment restarts comparison. */
export interface LiveOutput {
  readonly raw: string;
  distinct?: 'blank' | Partial<Record<OutputComparison, string>>;
}

/** Compare as collapseWhitespace does. A missing suffix may still
 * complete a word or add one, but an extra word or mismatched prefix
 * rules out a repetition for as long as the stream only grows. */
function sameWords(
  output: string,
  preview: string,
  key: OutputComparison,
  live: LiveOutput | undefined,
): boolean {
  const prior = live?.distinct;
  if (!preview || prior === 'blank' || prior?.[key] === preview) return false;
  if (output === preview) return /\S/.test(output);
  let rest = output.trimStart();
  if (!rest) {
    if (live) live.distinct = 'blank';
    return false;
  }
  for (const [word] of preview.matchAll(/\S+/g)) {
    if (!rest.startsWith(word)) {
      if (word.startsWith(rest)) return false;
      break;
    }
    if (/\S/.test(rest.charAt(word.length))) break;
    rest = rest.slice(word.length).trimStart();
  }
  if (!rest) return true;
  if (live) {
    const distinct = prior ?? {};
    distinct[key] = preview;
    live.distinct = distinct;
  }
  return false;
}

/**
 * Echoed headers and file links keep their full output for the complete
 * transcript. Text shown in full elsewhere needs no second copy. A link
 * stands for output only when the call supplied a usable path.
 */
function rowOutput(
  outputText: string,
  errorText: string,
  headerPreview: string,
  sections: SectionsOutput | undefined,
  live: LiveOutput | undefined,
): ToolRowOutput {
  if (!outputText) return { kind: 'empty' };
  const text = transcriptText(outputText);
  const withheld: ToolRowOutput = { kind: 'withheld', text };
  const repeated: ToolRowOutput = { kind: 'repeated' };
  // A collapsed header cannot be repeated in a shorter output.
  if (
    outputText.length >= headerPreview.length &&
    sameWords(outputText, headerPreview, 'header', live)
  )
    return withheld;
  if (sameWords(outputText, errorText, 'error', live)) return repeated;
  if (sections === 'rendered-by-sections') return repeated;
  if (sections === 'withheld') return withheld;
  if (
    sections === 'write-link' &&
    sameWords(outputText, TRIVIAL_WRITE_OUTPUT, 'confirmation', live)
  )
    return repeated;
  return { kind: 'shown', text };
}

// ---------------------------------------------------------------------------
// Timeout
// ---------------------------------------------------------------------------

/**
 * Per-tool default timeouts. Every entry is a timeout the tool actually
 * enforces: a tool with no timeout has no entry, so its row carries no limit
 * it will never hit. `action`, where present, is the one action value the
 * limit applies to; the tool's other actions have none.
 */
const TOOL_DEFAULT_TIMEOUTS: Readonly<
  Record<string, { readonly ms: number; readonly action?: string }>
> = {
  bash: { ms: BASH_TOOL_DEFAULT_TIMEOUT_MS },
  [EXECUTIONS_TOOL_NAME]: {
    ms: EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS * 1000,
    action: 'wait',
  },
};

/** The effective timeout of a call, from its input. */
function toolTimeoutMs(toolName: string, input: unknown): number | undefined {
  const spec = Object.hasOwn(TOOL_DEFAULT_TIMEOUTS, toolName)
    ? TOOL_DEFAULT_TIMEOUTS[toolName]
    : undefined;
  if (!spec) return undefined;
  if (!Predicate.isObject(input)) return spec.ms;
  if (spec.action && input.action !== spec.action) return undefined;
  // A background call returns at once: the limit is not what it waits on.
  if (input.run_in_background === true) return undefined;
  if (toolName === EXECUTIONS_TOOL_NAME) {
    return executionsWaitTimeoutSeconds(input.timeout) * 1000;
  }
  return typeof input.timeout === 'number' ? input.timeout : spec.ms;
}

// ---------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------

/** An open tool retains the sections its input describes. A later event
 * that states a new input, name or card discards them. */
export interface ToolSlot {
  base: TranscriptRowBase;
  log: ToolCallLog;
  call: Pick<ToolRow, 'section' | 'cutByRunEnd'>;
  prepared?: ReturnType<typeof prepareInput>;
}

function prepareInput({ toolName: raw, input, card, status }: ToolCallLog) {
  const toolName = raw.trim();
  const kind = toolDisplayKind(toolName);
  const mcp = isMcpToolName(toolName);
  const executions = normalizeToolName(toolName) === EXECUTIONS_TOOL_NAME;
  const description =
    kind === 'bash' && Predicate.isObject(input)
      ? collapseWhitespace(asString(input.description) ?? '')
      : '';
  return {
    headerLabel: card?.title ?? displayToolName(toolName),
    kind,
    mcp,
    executions,
    description,
    timeoutMs:
      status === TOOL_CALL_STATUS.IN_PROGRESS
        ? toolTimeoutMs(toolName, input)
        : undefined,
    preview: collapseWhitespace(deriveToolInputPreview(toolName, input)),
    body: inputSections({ toolName, input, card, kind, mcp, executions }),
  };
}

/** A tool's durable log stays on the row. While it prints, only the display
 * uses the live text in place of its recorded output and result. */
export function toolRow(
  slot: ToolSlot,
  ctx: ToolRowModelContext = {},
  live?: LiveOutput,
): ToolRow {
  const liveOutput = live?.raw;
  const { log, base, call } = slot;
  const prepared = (slot.prepared ??= prepareInput(log));
  if (log.status !== TOOL_CALL_STATUS.IN_PROGRESS) slot.prepared = undefined;
  const { kind, description, body } = prepared;
  const texts = toolCallTexts(
    liveOutput !== undefined && log.result !== undefined
      ? { ...log, result: undefined }
      : log,
  );
  const output =
    liveOutput === undefined
      ? toolCallOutput(log)
      : { parsed: liveOutput, text: liveOutput };
  const labeled =
    prepared.executions && ctx.lookupRun
      ? executionsSubagentSummary(log.input, ctx.lookupRun)
      : undefined;
  const inputPreview = labeled ?? prepared.preview;
  // A script is named only by its title. A shell command takes precedence
  // over the summary, even when a description replaces it in the header:
  // output that repeats the description is still a result. A failed call is
  // named by what it was asked: its error has a place of its own.
  const failed = log.status === TOOL_CALL_STATUS.FAILED;
  const echoPreview =
    kind === 'script' || ((kind === 'bash' || failed) && inputPreview)
      ? inputPreview
      : headerSummaryText(texts.headerSummary) || inputPreview;
  const { sections, output: sectionsOutput } = dispatchSections(
    body,
    output,
    failed,
    texts.userInstructionText !== '',
    prepared.mcp,
  );
  const shownOutput = rowOutput(
    output.text,
    texts.errorText,
    labeled === undefined ? echoPreview : collapseWhitespace(echoPreview),
    sectionsOutput,
    live,
  );
  // A user-feedback row shows the instruction, not the tool's error text: the
  // "error" is the user's own rejection.
  const errorPreview =
    texts.errorText && !texts.userInstructionText
      ? transcriptText(texts.errorText)
      : undefined;
  const userInstruction = texts.userInstructionText
    ? transcriptText(texts.userInstructionText)
    : undefined;
  const status: ToolRowStatus =
    log.status === TOOL_CALL_STATUS.IN_PROGRESS && ctx.interrupted === true
      ? 'interrupted'
      : log.status;
  const timeoutMs =
    status === TOOL_CALL_STATUS.IN_PROGRESS ? prepared.timeoutMs : undefined;

  const model: ToolRowModel = {
    headerLabel: prepared.headerLabel,
    headerPreview: description || echoPreview,
    ...(kind ? { kind } : {}),
    isEdit: body.kind === 'edit',
    sections,
    output: shownOutput,
    ...(body.kind === 'message' ? { sent: body.sent } : {}),
    ...(errorPreview ? { errorPreview } : {}),
    ...(userInstruction ? { userInstruction } : {}),
    showsNoOutputMarker:
      shownOutput.kind === 'empty' &&
      log.status === TOOL_CALL_STATUS.COMPLETED &&
      (kind === 'bash' || prepared.mcp),
    status,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(status === 'failed' && log.exitCode !== undefined
      ? { exitCode: log.exitCode }
      : {}),
  };
  return {
    ...base,
    ...call,
    kind: 'tool',
    model:
      call.cutByRunEnd === true
        ? { ...model, errorPreview: transcriptText(CUT_BY_RUN_END_NOTE) }
        : model,
    log,
  };
}
