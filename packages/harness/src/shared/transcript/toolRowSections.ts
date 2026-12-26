/**
 * The sections a tool states or its input describes, and what its output
 * adds to them. Only the latter changes as the call prints more text.
 */
import {
  Array as Arr,
  Option,
  Predicate,
  Record as EffectRecord,
  Schema,
} from 'effect';
import {
  AGENT_TOOL_NAME,
  DiffHunkSchema,
  LineChangesSchema,
  PROGRAM_TOOL_NAME,
  TASK_TOOL_NAME,
  McpToolOutputSchema,
  getProposalFileGroups,
  type LineChanges,
  type ToolCard,
} from '@shared/schemas';
import {
  asString,
  asStringArray,
  executionsWaitTimeoutSeconds,
  lineRangeOf,
  TOOL_RESULT_METADATA_FIELDS,
  type toolCallOutput,
} from '@shared/toolUse';
import {
  executionsAction,
  executionsMessage,
  executionsPath,
  executionsSql,
  type SentMessage,
} from '@shared/tools/executionsDisplay';
import {
  isEditLikeToolName,
  type ToolDisplayKind,
} from '@shared/tools/toolKind';

import { SCRIPT_RETURNED_HEADING } from './scriptCall';
import { stringifyPayload, transcriptText } from './transcriptText';
import type {
  ToolCodeSection,
  ToolFileSection,
  ToolSection,
  ToolTextSection,
} from './toolRowModel';

// ---------------------------------------------------------------------------
// Section builders
// ---------------------------------------------------------------------------

type ToolOutput = ReturnType<typeof toolCallOutput>;

/**
 * What a call's child answered (`subagent`, `self`): the `response` of the run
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

function payloadSections(label: string, value: unknown): ToolCodeSection[] {
  const { text, language } = stringifyPayload(value);
  return text.full ? [{ kind: 'code', label, text, language }] : [];
}

function workspaceFile(path: string): ToolFileSection {
  return { kind: 'file', label: 'File:', path, namespace: 'workspace' };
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
function withLineChanges(
  sections: readonly ToolSection[],
  output: unknown,
): readonly ToolSection[] {
  const edits = outputEdits(output);
  if (!edits.length) return sections;
  const changes = new Map<string, LineChanges>();
  for (const raw of edits) {
    const edit = Option.getOrUndefined(decodeOutputEdit(raw));
    if (edit?.path && edit.lineChanges)
      changes.set(edit.path, edit.lineChanges);
  }
  if (!changes.size) return sections;
  return sections.map((section) =>
    section.kind !== 'fileList'
      ? section
      : {
          ...section,
          files: section.files.map((file) => {
            const lineChanges = changes.get(file.path);
            return lineChanges ? { ...file, lineChanges } : file;
          }),
        },
  );
}

/** The fields the cards read from one of a tool's output `edits`. */
const decodeOutputEdit = Schema.decodeUnknownOption(
  Schema.Struct({
    path: Schema.optional(Schema.String),
    lineChanges: Schema.optional(LineChangesSchema),
    startLine: Schema.optional(Schema.Finite),
    hunks: Schema.optional(Schema.Array(DiffHunkSchema)),
  }),
);

/**
 * The old/new pair an edit-like call carries. No schema spans every producer:
 * the harness's `edit_file` writes `old_str`/`new_str`, a delegated Claude
 * `Edit` writes `old_string`/`new_string`, and `MultiEdit` nests an array of those,
 * so each candidate is read with explicit guards.
 */
function buildEditSections(
  input: Record<string, unknown>,
  filePath: string,
): ToolSection[] {
  const sections: ToolSection[] = [];
  // A file section labels every diff under it until the next file.
  // An unnamed edit reverts to the call's path or its fallback label.
  let labelledPath = filePath;
  for (const raw of Arr.isArray(input.edits) ? input.edits : [input]) {
    if (!Predicate.isObject(raw)) continue;
    const oldText = asString(raw.old_str) ?? asString(raw.old_string);
    const newText = asString(raw.new_str) ?? asString(raw.new_string);
    if (oldText === undefined || newText === undefined) continue;
    if (!sections.length && filePath) sections.push(workspaceFile(filePath));
    const path = inputFilePath(raw) || filePath;
    if (path && path !== labelledPath) sections.push(workspaceFile(path));
    sections.push({
      kind: 'diff',
      label: !path && labelledPath ? 'File: edit' : '',
      ...(!path ? { fileLabel: 'edit' } : {}),
      oldText,
      newText,
    });
    labelledPath = path;
  }
  return sections;
}

function buildExecutionsSections(input: unknown): ToolSection[] {
  if (!Predicate.isObject(input)) return [];
  const sections: ToolSection[] = [];
  const path = executionsPath(input);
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
  } else if (action === 'query') {
    const sql = executionsSql(input);
    if (sql !== undefined) sections.push(textSection('SQL:', sql));
  }

  const viewRange = lineRangeOf(input.range);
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
function buildDelegationSections(
  toolName: string,
  input: Record<string, unknown>,
): ToolSection[] {
  const sections: ToolSection[] = [];

  const program = toolName === PROGRAM_TOOL_NAME;
  const agent = asString(
    program ? input.name : (input.label ?? input.agentName),
  );
  const model = asString(input.model);
  // A task names no agent: it is the calling run again, so only a model it
  // names is worth a line.
  if (toolName === TASK_TOOL_NAME) {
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

  const groups = getProposalFileGroups({
    inputFiles: asStringArray(input.inputFiles) ?? [],
    contextFiles: asStringArray(input.contextFiles) ?? [],
    mediaFiles: asStringArray(input.mediaFiles) ?? [],
  });
  if (groups.length)
    sections.push({ kind: 'fileGroups', label: 'Files:', groups });
  return sections;
}

/** The output fields the structured MCP sections render. */
const MCP_STRUCTURED_FIELDS: ReadonlySet<string> = new Set(
  Object.keys(McpToolOutputSchema.fields),
);

const decodeMcpOutput = Schema.decodeUnknownOption(McpToolOutputSchema);

/**
 * MCP output is shown, structured when it can be and raw when it cannot.
 * MCP servers are not obliged to emit this output shape, so a schema
 * mismatch here is the intended "not structured output" path, not a producer
 * bug: it falls through to the raw `Result:` section below. A structured
 * output's fields outside the schema, which the parse strips, are shown as
 * they came in that same section, except the result metadata the row shows
 * on its own (`TOOL_RESULT_METADATA_FIELDS`).
 */
function mcpResultSections({ parsed: raw, text }: ToolOutput): ToolSection[] {
  if (!Predicate.isObject(raw))
    return text ? [textSection('Result:', text)] : [];
  const sections: ToolSection[] = [];
  const parsed = Option.getOrUndefined(decodeMcpOutput(raw));
  const textBlocks: string[] = [];
  const otherBlocks: unknown[] = [];
  for (const block of parsed?.contentBlocks ?? []) {
    if (block.type === 'text' && typeof block.text === 'string')
      textBlocks.push(block.text);
    else otherBlocks.push(block);
  }
  if (parsed?.status != null) {
    sections.push({ kind: 'status', label: 'Status:', status: parsed.status });
  }
  if (textBlocks.length > 0) {
    sections.push(textSection('Response:', textBlocks.join('\n\n')));
  }
  if (parsed && 'structuredContent' in parsed)
    sections.push(...payloadSections('Structured:', parsed.structuredContent));
  if (otherBlocks.length)
    sections.push(...payloadSections('Content:', otherBlocks));
  if (!sections.length) return text ? [textSection('Result:', text)] : [];
  const unrendered = EffectRecord.filter(
    raw,
    (_, field) =>
      !MCP_STRUCTURED_FIELDS.has(field) &&
      !TOOL_RESULT_METADATA_FIELDS.has(field),
  );
  if (!EffectRecord.isEmptyRecord(unrendered))
    sections.push(...payloadSections('Result:', unrendered));
  return sections;
}

/** A tool's answer handed on whole: read as its text, since JSON would show
 *  the text on one line with its breaks escaped. */
const ToolAnswer = Schema.Struct({
  output: Schema.optional(Schema.String),
  summary: Schema.String,
});

/**
 * A finished script's output, read apart by the value its result carries:
 * the value as JSON, and what the output says around it (a note before the
 * heading, the tail of the script's log after the value). Empty for a
 * script that returned nothing readable as JSON or whose output
 * does not hold its value, which then shows as plain output.
 */
function scriptReturn({ parsed, text }: ToolOutput): ToolSection[] {
  if (!Predicate.isObject(parsed) || parsed.value === undefined) return [];
  const json = JSON.stringify(parsed.value, null, 2);
  const at = text.indexOf(json);
  if (at === -1) return [];
  const note = text.slice(0, at).replace(SCRIPT_RETURNED_HEADING, '').trim();
  const log = text.slice(at + json.length).trim();
  const answer = Schema.decodeUnknownOption(ToolAnswer)(parsed.value, {
    onExcessProperty: 'error',
  });
  return [
    ...(note ? [textSection('', note)] : []),
    Option.isSome(answer)
      ? textSection('Returned:', answer.value.output ?? answer.value.summary)
      : codeSection('Returned:', json, 'json'),
    ...(log ? [textSection('', log)] : []),
  ];
}

function buildDefaultSections(input: unknown): ToolSection[] {
  if (input == null) return [];
  if (Predicate.isObject(input)) {
    const code = input.code ?? input.command;
    if (typeof code === 'string') return [codeSection('', code, 'shell')];
  }
  return payloadSections('', input);
}

/** The harness's native tools name the target file `path`; a delegated
 *  sub-agent's built-in Read/Write/Edit tools use Anthropic's own `file_path`. */
function inputFilePath(input: unknown): string {
  if (!Predicate.isObject(input)) return '';
  return asString(input.path) ?? asString(input.file_path) ?? '';
}

/** A stated card takes precedence. A tool whose arguments don't fit its
 * section builder falls back to the full input, even for an MCP name. */
export function inputSections(ctx: {
  readonly toolName: string;
  readonly input: unknown;
  readonly card?: ToolCard;
  readonly kind?: ToolDisplayKind;
  readonly mcp: boolean;
  readonly executions: boolean;
}): InputSections {
  const { toolName, input, card, kind } = ctx;
  if (card)
    return {
      kind: 'card',
      sections: card.sections.map((section) =>
        section.kind === 'text'
          ? { ...section, text: transcriptText(section.text) }
          : section,
      ),
    };
  const filePath = inputFilePath(input);
  if (isEditLikeToolName(toolName) && Predicate.isObject(input)) {
    const sections = buildEditSections(input, filePath);
    if (sections.length) return { kind: 'edit', sections, filePath };
  } else if (
    (kind === 'read' || kind === 'write') &&
    filePath &&
    Predicate.isObject(input)
  ) {
    const file = workspaceFile(filePath);
    if (kind === 'read') {
      const { start, end } = lineRangeOf(input.range);
      return {
        kind,
        sections: [
          {
            ...file,
            ...(start !== undefined ? { startLine: start } : {}),
            ...(end !== undefined ? { endLine: end } : {}),
          },
        ],
      };
    }
    return {
      kind,
      sections:
        typeof input.content === 'string'
          ? [file, codeSection('', input.content, 'file')]
          : [file],
    };
  } else if (kind === 'script') {
    const code = Predicate.isObject(input) ? asString(input.code) : undefined;
    if (code !== undefined && Predicate.isObject(input))
      return {
        kind,
        sections: [
          codeSection('', code, 'javascript'),
          ...Object.entries(
            Predicate.isObject(input.inputs) ? input.inputs : {},
          ).flatMap(([name, text]) =>
            typeof text === 'string'
              ? [codeSection(`inputs.${name}:`, text, 'plaintext')]
              : [],
          ),
        ],
      };
  } else if (ctx.executions) {
    // The header names the run it went to.
    const sent = Predicate.isObject(input) && executionsMessage(input);
    if (sent)
      return {
        kind: 'message',
        sections: [textSection('Message:', sent.text)],
        sent,
      };
    const sections = buildExecutionsSections(input);
    if (sections.length) return { kind: 'executions', sections };
  } else if (DELEGATION_TOOLS.has(toolName) && Predicate.isObject(input)) {
    const sections = buildDelegationSections(toolName, input);
    return {
      kind: 'delegation',
      sections,
      fallback: sections.length ? sections : buildDefaultSections(input),
    };
  } else if (ctx.mcp) {
    return { kind: 'mcp', sections: payloadSections('Arguments:', input) };
  }
  return { kind: 'default', sections: buildDefaultSections(input) };
}

type InputSections = { readonly sections: readonly ToolSection[] } & (
  | {
      readonly kind:
        | 'card'
        | 'default'
        | 'read'
        | 'write'
        | 'script'
        | 'executions'
        | 'mcp';
    }
  | { readonly kind: 'delegation'; readonly fallback: readonly ToolSection[] }
  | { readonly kind: 'edit'; readonly filePath: string }
  | { readonly kind: 'message'; readonly sent: SentMessage }
);

/** How a matched builder's sections stand for the call's output:
 *  `rendered-by-sections` when they hold its text, `withheld` when they say
 *  it in another form (an applied edit's diff, the file a read links to, a
 *  message sent), and `write-link` when a link stands for a bare
 *  confirmation, which the output may say more than. */
export type SectionsOutput = 'rendered-by-sections' | 'withheld' | 'write-link';

export function dispatchSections(
  input: InputSections,
  result: ToolOutput,
  failed: boolean,
  /** The person declined the call with a note, stored as its failure. */
  declined: boolean,
  mcp: boolean,
): {
  sections: readonly ToolSection[];
  output?: SectionsOutput;
} {
  const { kind } = input;
  let { sections } = input;
  if (kind === 'default') return { sections };
  if (kind === 'card')
    return { sections: withLineChanges(sections, result.parsed) };
  if (kind === 'message') return { sections, output: 'withheld' };

  // MCP suppresses raw output even when another builder matched first.
  // For example, mcp:server/edit has a diff and suppresses raw output.
  let holdsOutput = mcp;
  if ((kind === 'edit' && input.filePath) || kind === 'write') {
    // The call's own file leads its sections: the link opens it where the
    // edit begins, and the hunks are what a host shows as its diff.
    const first = outputEdits(result.parsed)[0];
    const applied =
      first === undefined
        ? undefined
        : Option.getOrUndefined(decodeOutputEdit(first));
    const [file, ...rest] = sections;
    if (applied && file?.kind === 'file') {
      const { startLine, hunks } = applied;
      sections = [
        {
          ...file,
          ...(startLine !== undefined && { startLine }),
          ...(hunks?.length && { hunks }),
        },
        ...rest,
      ];
    }
  } else if (kind === 'script' && !failed) {
    const returned = scriptReturn(result);
    if (returned.length) {
      sections = [...sections, ...returned];
      holdsOutput = true;
    }
  } else if (kind === 'delegation') {
    const answer = childAnswer(result.parsed);
    if (answer) sections = [...sections, textSection('Result:', answer)];
    else if (!sections.length) return { sections: input.fallback };
    holdsOutput ||= answer !== undefined;
  } else if (kind === 'mcp') {
    const extra = mcpResultSections(result);
    if (extra.length) sections = [...sections, ...extra];
  }
  // A failed edit changed nothing, so its row shows the failure and no diff.
  // A declined one keeps the change the person's note is about.
  if (kind === 'edit' && failed && !declined)
    sections = sections.filter((section) => section.kind !== 'diff');
  // An applied diff stands for its confirmation.
  if (holdsOutput) return { sections, output: 'rendered-by-sections' };
  if (kind === 'edit' && !failed) return { sections, output: 'withheld' };
  if (kind === 'read') return { sections, output: 'withheld' };
  if (kind === 'write') return { sections, output: 'write-link' };
  return { sections };
}
