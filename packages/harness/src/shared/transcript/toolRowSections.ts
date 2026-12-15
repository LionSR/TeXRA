/**
 * The per-tool section builders behind {@link dispatchSections}: a flat list of
 * independent matchers that turn a normalized tool call into the structured
 * sections a host paints. Split out of `toolRowModel.ts`, which keeps the
 * section type definitions, the header preview, output suppression, and the
 * projection itself — the dispatch table is the only boundary between them.
 */
import {
  Array as Arr,
  Option,
  Predicate,
  Record as EffectRecord,
  Result,
  Schema,
} from 'effect';
import {
  AGENT_TOOL_NAME,
  EXECUTIONS_TOOL_NAME,
  LineChangesSchema,
  PROGRAM_TOOL_NAME,
  TASK_TOOL_NAME,
  McpToolOutputSchema,
  getProposalFileGroups,
  type LineChanges,
  type ProposalFileGroup,
} from '@shared/schemas';
import {
  executionsWaitTimeoutSeconds,
  lineRangeOf,
  TOOL_RESULT_METADATA_FIELDS,
} from '@shared/toolUse';
import { executionsAction } from '@shared/tools/executionsDisplay';
import {
  isMcpToolName,
  normalizeToolName,
} from '@shared/tools/toolDisplayName';
import { isEditLikeToolName, toolDisplayKind } from '@shared/tools/toolKind';

import { SCRIPT_RETURNED_HEADING } from './scriptCall';
import { stringifyPayload, transcriptText } from './transcriptText';
import type {
  ToolCodeSection,
  ToolFileGroupsSection,
  ToolSection,
  ToolTextSection,
} from './toolRowModel';

// ---------------------------------------------------------------------------
// Section builders
// ---------------------------------------------------------------------------

type SectionContext = {
  readonly toolName: string;
  readonly input: unknown;
  readonly filePath: string;
  readonly parsedOutput: unknown;
  readonly outputText: string;
  /** The call's terminal status is `failed`. */
  readonly failed: boolean;
};

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter(Predicate.isString);
}

/**
 * What a call's child answered (`agent`, `self`): the `response` of the run
 * output its result's typed `value` carries, so no surface reads it from
 * the delivery envelope its parent's model got. Undefined for a call that
 * ran no child to its end (one sent to the background, a failure).
 */
export function childAnswer(output: unknown): string | undefined {
  const value = Predicate.isObject(output) ? output.value : undefined;
  return Predicate.isObject(value) && typeof value.response === 'string'
    ? value.response
    : undefined;
}

function textSection(label: string, body: string): ToolTextSection {
  return { kind: 'text', label, text: transcriptText(body) };
}

function codeSection(
  label: string,
  body: string,
  language: string,
): ToolCodeSection {
  return { kind: 'code', label, text: transcriptText(body), language };
}

function fileGroupsSection(
  groups: readonly ProposalFileGroup[],
): ToolFileGroupsSection | undefined {
  return groups.length === 0
    ? undefined
    : { kind: 'fileGroups', label: 'Files:', groups };
}

/** The `edits` array a tool attaches to its structured output, undecoded. */
function outputEdits(output: unknown): readonly unknown[] {
  return Predicate.hasProperty(output, 'edits') && Array.isArray(output.edits)
    ? output.edits
    : [];
}

/**
 * The line changes a call's output `edits` report, by path: what a card the
 * tool stated shows beside each file it lists, since the tool states its card
 * from its input, before any edit is made.
 */
export function outputLineChanges(
  output: unknown,
): ReadonlyMap<string, LineChanges> {
  return new Map(
    Arr.filterMap(outputEdits(output), (raw) => {
      const edit = Option.getOrUndefined(decodeOutputEdit(raw));
      return edit?.path && edit.lineChanges
        ? Result.succeed([edit.path, edit.lineChanges] as const)
        : Result.failVoid;
    }),
  );
}

/** The fields the cards read from one of a tool's output `edits`. */
const decodeOutputEdit = Schema.decodeUnknownOption(
  Schema.Struct({
    path: Schema.optional(Schema.String),
    lineChanges: Schema.optional(LineChangesSchema),
    startLine: Schema.optional(Schema.Finite),
  }),
);

/**
 * The old/new pair an edit-like call carries. No schema spans every producer:
 * the harness's `edit_file` writes `old_str`/`new_str`, a delegated Claude
 * `Edit` writes `old_string`/`new_string`, and `MultiEdit` nests an array of those,
 * so each candidate is read with explicit guards.
 */
function editCandidates(
  input: unknown,
): { oldText: string; newText: string; path?: string }[] {
  if (!Predicate.isObject(input)) return [];
  const source = Array.isArray(input.edits) ? input.edits : [input];
  return source
    .map((raw) => {
      if (!Predicate.isObject(raw)) return undefined;
      const oldText = asString(raw.old_str) ?? asString(raw.old_string);
      const newText = asString(raw.new_str) ?? asString(raw.new_string);
      if (oldText === undefined || newText === undefined) return undefined;
      // Read by the same rule as the top-level path: a `MultiEdit` can span
      // files, and then the per-edit path is the only thing that says which.
      const path = inputFilePath(raw);
      return { oldText, newText, ...(path ? { path } : {}) };
    })
    .filter(Predicate.isNotNullish);
}

function buildEditSections(ctx: SectionContext): ToolSection[] {
  const candidates = editCandidates(ctx.input);
  if (candidates.length === 0) return [];
  const sections: ToolSection[] = [];
  const startLine = Option.getOrUndefined(
    decodeOutputEdit(outputEdits(ctx.parsedOutput)[0]),
  )?.startLine;
  // Tracks which file the diffs emitted so far belong to. Painters label a run
  // of diff sections by the most recent `file` section above them, so this is
  // the state that keeps a multi-file edit honest. `edit` preserves the CLI's
  // fallback label when neither the candidate nor the call names a file.
  let labelledPath = ctx.filePath || 'edit';
  let labelledFallback = !ctx.filePath;
  if (ctx.filePath) {
    sections.push({
      kind: 'file',
      label: 'File:',
      path: ctx.filePath,
      namespace: 'workspace',
      ...(startLine !== undefined ? { startLine } : {}),
    });
  }
  for (const candidate of candidates) {
    // A `MultiEdit` spanning several files carries a path per edit. Resolve the
    // fallback independently for every candidate so a pathless edit after a
    // named one returns to the call-level label instead of inheriting its
    // predecessor's file.
    const usesFallback = candidate.path === undefined && !ctx.filePath;
    const effectivePath = candidate.path ?? (ctx.filePath || 'edit');
    const switchedToFallback = usesFallback && !labelledFallback;
    if (!usesFallback && (effectivePath !== labelledPath || labelledFallback)) {
      sections.push({
        kind: 'file',
        label: 'File:',
        path: effectivePath,
        namespace: 'workspace',
      });
    }
    labelledPath = effectivePath;
    labelledFallback = usesFallback;
    sections.push({
      kind: 'diff',
      label: switchedToFallback ? 'File: edit' : '',
      ...(usesFallback ? { fileLabel: 'edit' } : {}),
      oldText: candidate.oldText,
      newText: candidate.newText,
    });
  }
  return sections;
}

function buildReadSections(ctx: SectionContext): ToolSection[] {
  if (!ctx.filePath) return [];
  const { start, end } = lineRangeOf(
    Predicate.isObject(ctx.input) ? ctx.input.range : undefined,
  );
  return [
    {
      kind: 'file',
      label: 'File:',
      path: ctx.filePath,
      namespace: 'workspace',
      ...(start !== undefined ? { startLine: start } : {}),
      ...(end !== undefined ? { endLine: end } : {}),
    },
  ];
}

function buildWriteSections(ctx: SectionContext): ToolSection[] {
  if (!ctx.filePath) return [];
  const sections: ToolSection[] = [
    {
      kind: 'file',
      label: 'File:',
      path: ctx.filePath,
      namespace: 'workspace',
    },
  ];
  const content =
    Predicate.isObject(ctx.input) && typeof ctx.input.content === 'string'
      ? ctx.input.content
      : undefined;
  if (content !== undefined) sections.push(codeSection('', content, 'file'));
  return sections;
}

function buildExecutionsSections(ctx: SectionContext): ToolSection[] {
  const { input } = ctx;
  if (!Predicate.isObject(input)) return [];
  const sections: ToolSection[] = [];
  const path = asString(input.path) ?? '';
  if (path) {
    sections.push({
      kind: 'file',
      label: 'Path:',
      path,
      namespace: 'run',
    });
  }

  const action = executionsAction(input);
  if (action === 'wait') {
    const timeout = executionsWaitTimeoutSeconds(input.timeout);
    sections.push(textSection('Action:', `wait (timeout: ${timeout}s)`));
  } else if (action === 'kill') {
    sections.push(textSection('Action:', 'kill'));
  } else if (action === 'send' && typeof input.message === 'string') {
    sections.push(textSection('Message:', input.message));
  } else if (action === 'query' && typeof input.sql === 'string') {
    sections.push(textSection('SQL:', input.sql));
  }

  const viewRange = lineRangeOf(input.view_range);
  if (viewRange.start !== undefined)
    sections.push(
      textSection(
        'Range:',
        `lines ${viewRange.start}-${viewRange.end ?? 'end'}`,
      ),
    );
  if (typeof input.offset === 'number') {
    sections.push(textSection('Offset:', String(input.offset)));
  }
  if (typeof input.limit === 'number') {
    sections.push(textSection('Limit:', String(input.limit)));
  }
  return sections;
}

/** The tools whose call launches a run: its card shows the launch and,
 *  for a child, its answer. */
const DELEGATION_TOOLS: ReadonlySet<string> = new Set([
  AGENT_TOOL_NAME,
  PROGRAM_TOOL_NAME,
  TASK_TOOL_NAME,
]);

/**
 * A delegation tool's input derives from a host-only schema, so each
 * displayed field is read with its own guard.
 */
function buildDelegationSections(ctx: SectionContext): ToolSection[] {
  const { input } = ctx;
  if (!Predicate.isObject(input)) return [];
  const sections: ToolSection[] = [];

  const program = ctx.toolName === PROGRAM_TOOL_NAME;
  const agent = asString(
    program ? input.name : (input.label ?? input.agentName),
  );
  const model = asString(input.model);
  // A task names no agent: it is the calling run again, so only a model it
  // names is worth a line.
  if (ctx.toolName === TASK_TOOL_NAME) {
    if (model)
      sections.push({ kind: 'identifier', label: 'Model:', value: model });
  } else if (agent || model) {
    sections.push({
      kind: 'identifier',
      label: program ? 'Program:' : 'Agent:',
      value: agent ?? 'unknown',
      ...(model ? { note: model } : {}),
    });
  }

  const instruction = asString(input.prompt);
  if (instruction) sections.push(textSection('Instruction:', instruction));

  const files = fileGroupsSection(
    getProposalFileGroups({
      inputFiles: toStringArray(input.inputFiles),
      contextFiles: toStringArray(input.contextFiles),
      mediaFiles: toStringArray(input.mediaFiles),
    }),
  );
  if (files) sections.push(files);

  // The answer, typed: the card never prints the `<subagent-result>` XML
  // the parent's model reads.
  const answer = childAnswer(ctx.parsedOutput);
  if (answer) sections.push(textSection('Result:', answer));
  return sections;
}

function isMcpTextBlock(block: unknown): block is { text: string } {
  return (
    Predicate.isObject(block) &&
    block.type === 'text' &&
    typeof block.text === 'string'
  );
}

/** The output fields the structured MCP sections render. */
const MCP_STRUCTURED_FIELDS: ReadonlySet<string> = new Set(
  Object.keys(McpToolOutputSchema.fields),
);

/**
 * MCP output is shown, structured when it can be and raw when it cannot.
 * MCP servers are not obliged to emit this output shape, so a schema
 * mismatch here is the intended "not structured output" path, not a producer
 * bug: it falls through to the raw `Result:` section below. A structured
 * output's fields outside the schema, which the parse strips, are shown as
 * they came in that same section, except the result metadata the row shows
 * on its own (`TOOL_RESULT_METADATA_FIELDS`).
 */
function buildMcpSections(ctx: SectionContext): ToolSection[] {
  const sections: ToolSection[] = [];
  const args = stringifyPayload(ctx.input);
  if (args.text.full) {
    sections.push({
      kind: 'code',
      label: 'Arguments:',
      text: args.text,
      language: args.language,
    });
  }

  const parsed = Result.getOrElse(
    Schema.decodeUnknownResult(Schema.NullOr(McpToolOutputSchema))(
      ctx.parsedOutput,
    ),
    () => null,
  );
  const blocks = Array.isArray(parsed?.contentBlocks)
    ? parsed.contentBlocks
    : [];
  const [textBlocks, otherBlocks] = Arr.partition(blocks, (block) =>
    isMcpTextBlock(block) ? Result.succeed(block.text) : Result.fail(block),
  );
  let structured = false;

  if (parsed?.status != null) {
    sections.push({ kind: 'status', label: 'Status:', status: parsed.status });
    structured = true;
  }
  if (textBlocks.length > 0) {
    sections.push(textSection('Response:', textBlocks.join('\n\n')));
    structured = true;
  }
  if (parsed && 'structuredContent' in parsed) {
    const payload = stringifyPayload(parsed.structuredContent);
    if (payload.text.full) {
      sections.push({
        kind: 'code',
        label: 'Structured:',
        text: payload.text,
        language: payload.language,
      });
      structured = true;
    }
  }
  if (otherBlocks.length > 0) {
    const payload = stringifyPayload(otherBlocks);
    if (payload.text.full) {
      sections.push({
        kind: 'code',
        label: 'Content:',
        text: payload.text,
        language: payload.language,
      });
      structured = true;
    }
  }
  if (!structured) {
    if (ctx.outputText) sections.push(textSection('Result:', ctx.outputText));
    return sections;
  }
  const unrendered = Predicate.isObject(ctx.parsedOutput)
    ? EffectRecord.filter(
        ctx.parsedOutput,
        (_, field) =>
          !MCP_STRUCTURED_FIELDS.has(field) &&
          !TOOL_RESULT_METADATA_FIELDS.has(field),
      )
    : {};
  if (!EffectRecord.isEmptyRecord(unrendered)) {
    const payload = stringifyPayload(unrendered);
    sections.push({
      kind: 'code',
      label: 'Result:',
      text: payload.text,
      language: payload.language,
    });
  }
  return sections;
}

/**
 * A finished script's output, read apart by the value its result carries:
 * the value as JSON, and what the output says around it (a note before the
 * heading, the tail of the script's log after the value). Undefined for a
 * script that returned nothing readable as JSON, failed, or whose output
 * does not hold its value, which then shows as plain output.
 */
function scriptReturn(
  ctx: SectionContext,
): { json: string; note: string; log: string } | undefined {
  const value = Predicate.isObject(ctx.parsedOutput)
    ? ctx.parsedOutput.value
    : undefined;
  if (ctx.failed || value === undefined) return undefined;
  const json = JSON.stringify(value, null, 2);
  const at = ctx.outputText.indexOf(json);
  if (at === -1) return undefined;
  return {
    json,
    note: ctx.outputText
      .slice(0, at)
      .replace(SCRIPT_RETURNED_HEADING, '')
      .trim(),
    log: ctx.outputText.slice(at + json.length).trim(),
  };
}

function buildScriptSections(ctx: SectionContext): ToolSection[] {
  const code = Predicate.isObject(ctx.input)
    ? asString(ctx.input.code)
    : undefined;
  if (code === undefined) return [];
  const returned = scriptReturn(ctx);
  return [
    codeSection('', code, 'javascript'),
    ...(returned === undefined
      ? []
      : [
          ...(returned.note ? [textSection('', returned.note)] : []),
          codeSection('Returned:', returned.json, 'json'),
          ...(returned.log ? [textSection('', returned.log)] : []),
        ]),
  ];
}

function buildDefaultSections(ctx: SectionContext): ToolSection[] {
  const { input } = ctx;
  if (input == null) return [];
  if (Predicate.isObject(input)) {
    const code = input.code ?? input.command;
    if (typeof code === 'string') return [codeSection('', code, 'shell')];
  }
  const payload = stringifyPayload(input);
  if (!payload.text.full) return [];
  return [
    { kind: 'code', label: '', text: payload.text, language: payload.language },
  ];
}

/** The harness's native tools name the target file `path`; a delegated
 *  sub-agent's built-in Read/Write/Edit tools use Anthropic's own `file_path`. */
export function inputFilePath(input: unknown): string {
  if (!Predicate.isObject(input)) return '';
  return asString(input.path) ?? asString(input.file_path) ?? '';
}

const SECTION_BUILDERS: readonly {
  readonly match: (ctx: SectionContext) => boolean;
  readonly build: (ctx: SectionContext) => ToolSection[];
  /**
   * Set when this builder's file link is what makes the generic output block
   * redundant. `dispatchSections` reads it to tag the row's output
   * `read-link`/`write-link` rather than re-deriving the tool kind, because
   * these matchers also require a file path: a `read` call whose input
   * carries no path builds no link, and its output must still be shown.
   */
  readonly fileLinkKind?: 'read' | 'write';
}[] = [
  {
    match: (ctx) =>
      isEditLikeToolName(ctx.toolName) && Predicate.isObject(ctx.input),
    build: buildEditSections,
  },
  {
    match: (ctx) =>
      toolDisplayKind(ctx.toolName) === 'read' && Boolean(ctx.filePath),
    build: buildReadSections,
    fileLinkKind: 'read',
  },
  {
    match: (ctx) =>
      toolDisplayKind(ctx.toolName) === 'write' && Boolean(ctx.filePath),
    build: buildWriteSections,
    fileLinkKind: 'write',
  },
  {
    match: (ctx) => toolDisplayKind(ctx.toolName) === 'script',
    build: buildScriptSections,
  },
  {
    match: (ctx) => normalizeToolName(ctx.toolName) === EXECUTIONS_TOOL_NAME,
    build: buildExecutionsSections,
  },
  {
    match: (ctx) =>
      DELEGATION_TOOLS.has(ctx.toolName) && Predicate.isObject(ctx.input),
    build: buildDelegationSections,
  },
  { match: (ctx) => isMcpToolName(ctx.toolName), build: buildMcpSections },
];

/** How a matched builder's sections stand for the call's output:
 *  `rendered-by-sections` when they hold its text, `replaced-by-diff` when
 *  an applied edit's diff says what its confirmation would, and the file
 *  link the builder built (`read-link`, `write-link`) otherwise. */
export type SectionsOutput =
  | 'rendered-by-sections'
  | 'replaced-by-diff'
  | 'read-link'
  | 'write-link';

export function dispatchSections(ctx: SectionContext): {
  sections: ToolSection[];
  output?: SectionsOutput;
} {
  for (const { match, build, fileLinkKind } of SECTION_BUILDERS) {
    if (!match(ctx)) continue;
    // A matched builder that finds nothing displayable (an edit-like tool
    // whose input shape it does not recognize) falls through to the generic
    // renderer instead of leaving the row bare.
    const sections = build(ctx);
    if (sections.length === 0) break;
    // Whether the row should not repeat the call's raw output text: either the
    // built sections already present its result, or it is an MCP call, whose
    // raw output is always suppressed by rule. These tool-kind checks are
    // deliberate, not a redundant re-run of the match above: the MCP rule is a
    // cross-cutting precedence the match does not capture. The overlap that
    // makes it load-bearing: a call `isMcpToolName` accepts (an MCP tool, in
    // any of the name shapes it recognizes) whose tool segment is
    // `edit`/`multiedit` or carries `str_replace`/`text_editor`
    // (e.g. `mcp:<server>/edit`) is also `isEditLikeToolName`, so it matches
    // the edit builder first and shows a diff while its raw output is dropped,
    // not rendered by those sections. Reading this off the matched (edit) row
    // would tag it `replaced-by-diff` instead of `rendered-by-sections`.
    const holdsOutput =
      isMcpToolName(ctx.toolName) ||
      (toolDisplayKind(ctx.toolName) === 'script' &&
        scriptReturn(ctx) !== undefined) ||
      (DELEGATION_TOOLS.has(ctx.toolName) &&
        childAnswer(ctx.parsedOutput) !== undefined);
    // A diff shows what an edit changed, so it stands for the output only
    // when the edit applied: a failed edit's output is its failure, which
    // no diff shows, and a host may paint no diff for it at all.
    const diffStandsIn =
      !ctx.failed && sections.some((section) => section.kind === 'diff');
    const output: SectionsOutput | undefined = holdsOutput
      ? 'rendered-by-sections'
      : diffStandsIn
        ? 'replaced-by-diff'
        : fileLinkKind && `${fileLinkKind}-link`;
    return { sections, ...(output && { output }) };
  }
  return { sections: buildDefaultSections(ctx) };
}
