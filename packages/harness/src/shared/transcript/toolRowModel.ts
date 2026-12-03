/**
 * The one projection from a tool card to everything a host paints
 * for a tool row: header label, header preview, the structured sections that
 * describe the call, its output and error, and the measurements a host needs
 * to elide any of them.
 *
 * Before this module the two hosts assembled tool rows independently. The
 * progress view parsed delegation and MCP inputs into typed
 * sections while the CLI fell through to `JSON.stringify(input)`; the CLI
 * showed output only for `bash` and MCP while the progress view showed it for
 * everything else. Both halves live here now — sections are data, never
 * markup, so the Lit and Ink layers are the only per-host code left.
 */
import { Predicate } from 'effect';
import {
  EXECUTIONS_TOOL_NAME,
  TOOL_CALL_STATUS,
  type ProposalFileGroup,
  type ToolCallLog,
  type ToolCallStatus,
} from '@shared/schemas';
import {
  BASH_TOOL_DEFAULT_TIMEOUT_MS,
  EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS,
  executionsWaitTimeoutSeconds,
  toolCallOutput,
  toolCallTexts,
} from '@shared/toolUse';
import {
  executionsSubagentSummary,
  type RunLabels,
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
  inputFilePath,
  outputLineChanges,
} from './toolRowSections';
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
  readonly lineChanges?: { readonly added: number; readonly removed: number };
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
 * its width, a file link, an edit's diff), keeping its untruncated text for a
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

export interface ToolRowModelContext {
  /** The session's runs by id, for the `executions` header summary. */
  readonly runLabels?: RunLabels;
  /** Nobody drives the call's run: an open call reads as `interrupted`. */
  readonly interrupted?: boolean;
}

/** Entire output of a `write`-kind tool that wrote a file and said so. */
const TRIVIAL_WRITE_OUTPUT = 'written';

// ---------------------------------------------------------------------------
// Header
// ---------------------------------------------------------------------------

/** Cut a header summary at the point it starts quoting streamed output, so a
 *  tool that folds stdout into its summary does not push the actual summary
 *  off the row. No length cut — that belongs to the painter. */
function headerSummaryText(summary: string): string {
  const oneLine = collapseWhitespace(summary);
  const marker = oneLine.search(/\s+<(?:stdout|stderr)>/i);
  return marker >= 0 ? oneLine.slice(0, marker).trim() || oneLine : oneLine;
}

/**
 * The header preview both hosts show, and the only statement of its
 * precedence: a `bash`-kind call is named by the model's description, else its
 * command (the input preview), else its summary; a `script` by its title, and
 * by nothing when it has none; every other tool reports its own summary first
 * and falls back to the input preview while it is still in flight. An
 * `executions` call names its child runs by label: the session view passes
 * its runs as `runLabels`, so the label lands in the row once, for every host.
 */
function toolHeaderPreview(
  toolName: string,
  input: unknown,
  headerSummary: string,
  ctx: ToolRowModelContext,
): string {
  const labeled =
    normalizeToolName(toolName) === EXECUTIONS_TOOL_NAME && ctx.runLabels
      ? executionsSubagentSummary(input, ctx.runLabels)
      : undefined;
  const inputPreview =
    labeled ?? collapseWhitespace(deriveToolInputPreview(toolName, input));
  const summary = headerSummaryText(headerSummary);
  const kind = toolDisplayKind(toolName);
  // A script is named by its title (the input preview) in every state.
  if (kind === 'script') return inputPreview;
  if (kind !== 'bash') return summary || inputPreview;
  // The model's description names a command; the command itself stays in the
  // row's code section.
  const description =
    Predicate.isObject(input) && typeof input.description === 'string'
      ? collapseWhitespace(input.description)
      : '';
  return description || inputPreview || summary;
}

// ---------------------------------------------------------------------------
// Output suppression — the one ruleset
// ---------------------------------------------------------------------------

/**
 * Tool output is SHOWN, unless there is none (`empty`). It is kept out of
 * the generic output block only when that block would repeat something the
 * row already says. The row paints it in full elsewhere (`repeated`) when
 * it is exactly the error text, when the matched section builder's sections
 * hold it (MCP structured/`Result:` sections, a script's return, a child
 * run's answer), or when a `write`-kind call's whole output is `written`.
 * The row says it in another form (`withheld`) when it is exactly the header
 * preview, when an applied edit's diff says what the confirmation would, or
 * when a `read`-kind call's file link is the content.
 *
 * The file-link cases are keyed on the link the section builder actually
 * built, not on the tool kind: a `read`/`write` call whose input carries no
 * path builds no link, and suppressing its output would drop the result with
 * nothing shown in its place.
 *
 * MCP output is shown, through the structured sections. The CLI's former
 * "hide unless bash or MCP" allowlist is gone: terminal economy is a paint-
 * time head/tail elision, never a decision to drop the data.
 */
function rowOutput(
  outputText: string,
  errorText: string,
  headerPreview: string,
  carriesOutput: 'rendered-by-sections' | 'replaced-by-diff' | undefined,
  fileLinkKind: 'read' | 'write' | undefined,
): ToolRowOutput {
  if (!outputText) return { kind: 'empty' };
  const text = transcriptText(outputText);
  const withheld: ToolRowOutput = { kind: 'withheld', text };
  const repeated: ToolRowOutput = { kind: 'repeated' };
  const collapsed = collapseWhitespace(outputText);
  if (collapsed && collapsed === collapseWhitespace(headerPreview)) {
    return withheld;
  }
  if (collapsed && collapsed === collapseWhitespace(errorText)) {
    return repeated;
  }
  if (carriesOutput === 'rendered-by-sections') return repeated;
  if (carriesOutput === 'replaced-by-diff') return withheld;
  if (fileLinkKind === 'read') return withheld;
  if (fileLinkKind === 'write' && outputText.trim() === TRIVIAL_WRITE_OUTPUT) {
    return repeated;
  }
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
  if (!Object.hasOwn(TOOL_DEFAULT_TIMEOUTS, toolName)) return undefined;
  const spec = TOOL_DEFAULT_TIMEOUTS[toolName];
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

export function toolRowModel(
  log: ToolCallLog,
  ctx: ToolRowModelContext = {},
): ToolRowModel {
  const { input, card } = log;
  const toolName = log.toolName.trim();
  const texts = toolCallTexts(log);
  const output = toolCallOutput(log);
  const headerPreview = toolHeaderPreview(
    toolName,
    input,
    texts.headerSummary,
    ctx,
  );
  // A card the tool stated is painted as given, its file lists with the
  // line changes the call's output edits report; any other call's sections
  // are derived from its name and input.
  const lineChanges = card ? outputLineChanges(output.parsed) : undefined;
  const { sections, carriesOutput, fileLinkKind } = card
    ? {
        sections: card.sections.map((section): ToolSection => {
          if (section.kind === 'text')
            return { ...section, text: transcriptText(section.text) };
          if (section.kind !== 'fileList') return section;
          return {
            ...section,
            files: section.files.map((file) => {
              const changes = lineChanges?.get(file.path);
              return changes ? { ...file, lineChanges: changes } : file;
            }),
          };
        }),
        carriesOutput: undefined,
        fileLinkKind: undefined,
      }
    : dispatchSections({
        toolName,
        input,
        filePath: inputFilePath(input),
        parsedOutput: output.parsed,
        outputText: output.text,
        failed: log.status === TOOL_CALL_STATUS.FAILED,
      });

  // A bash call's output is its result even when it echoes the description,
  // so the duplicate check compares against the command, as before
  // descriptions named the row.
  const echoPreview =
    toolDisplayKind(toolName) === 'bash'
      ? collapseWhitespace(deriveToolInputPreview(toolName, input)) ||
        headerSummaryText(texts.headerSummary)
      : headerPreview;
  const shownOutput = rowOutput(
    output.text,
    texts.errorText,
    echoPreview,
    carriesOutput,
    fileLinkKind,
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
    status === TOOL_CALL_STATUS.IN_PROGRESS
      ? toolTimeoutMs(toolName, input)
      : undefined;

  const kind = toolDisplayKind(toolName);
  return {
    headerLabel: card?.title ?? displayToolName(toolName),
    headerPreview,
    ...(kind ? { kind } : {}),
    isEdit: sections.some((section) => section.kind === 'diff'),
    sections,
    output: shownOutput,
    ...(errorPreview ? { errorPreview } : {}),
    ...(userInstruction ? { userInstruction } : {}),
    showsNoOutputMarker:
      shownOutput.kind === 'empty' &&
      log.status === TOOL_CALL_STATUS.COMPLETED &&
      (kind === 'bash' || isMcpToolName(toolName)),
    status,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(status === 'failed' && log.exitCode !== undefined
      ? { exitCode: log.exitCode }
      : {}),
  };
}
