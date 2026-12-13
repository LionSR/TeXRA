/**
 * The `program` tool: start a program (one a plugin registers or carries,
 * or one the agent wrote for itself) by name as a child of the calling run.
 * The child is a run opened on the program (`AgentConfig.script` of kind
 * `program`), launched through the same core as `agent`
 * (`launchChildAgent`): one proposal, one reuse key, one awaited or
 * background child. A model that wants a conversation calls `agent`
 * instead.
 */
import { Schema } from 'effect';

import { PROGRAMS_DIRECTORY } from '@common/plugins/pluginPrograms';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import { OWN_PROGRAM_PREFIX, PROGRAM_TOOL_NAME } from '@shared/schemas';
import { defineTool, type DefinedTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';

import { ChildReturnsSchema } from './agentChild';
import { launchChildAgent } from './AgentTool';
import { CALL_FIELDS, fileList } from './inputFields';

const ProgramInputSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1)).annotate({
    description: 'The program to start, by its name.',
  }),
  prompt: optionalInput(
    Schema.String,
    'The instruction the program follows, in plain prose: what to change, from which point of view, and what to keep. Omit for the program as written.',
  ),
  inputFiles: fileList('The files it works on.'),
  contextFiles: fileList(
    'Read-only context (guidance, references, style files). Say in the prompt what each is for.',
  ),
  mediaFiles: fileList('Images, figures, PDFs or audio.'),
  args: optionalInput(
    Schema.Record(Schema.String, Schema.Json),
    "The program's own arguments, as its description names them.",
  ),
  ...CALL_FIELDS,
});
type ProgramInput = typeof ProgramInputSchema.Type;

export const ProgramTool: DefinedTool<ProgramInput, PluginToolServices> =
  defineTool({
    name: PROGRAM_TOOL_NAME,
    requiresApproval: 'inBody',
    // A resumed call finds the child its earlier attempt launched.
    replay: 'safe',
    lane: 'own',
    scriptGlobal: { positional: 'name' },
    returns: ChildReturnsSchema,
    description: `Start a program by name, as a child of this run: a fixed procedure a plugin ships or you wrote, run over the files you pass.

A file you write at \`${PROGRAMS_DIRECTORY}/<name>.js\` in the project memory folder, when your instructions list one, is the program \`${OWN_PROGRAM_PREFIX}:<name>\` from your next step, and in later conversations in this project. It begins with \`export const description = '...';\` and \`export const uses = ['...'];\` (the tools it is offered), each a quoted literal, and its \`export default async (args, { instruction, inputFiles, contextFiles, mediaFiles }) => { ... }\` calls those tools as a script does and returns the program's result.

In scripts, \`await program(name, opts)\` waits for the result. Use \`timeoutMs\` only when waiting. With \`background: true\` you get \`{ runId }\` immediately and a follow-up when finished. Direct calls run in the background. One-shot runs always wait.

\`cost\` covers the program and \`spent\` covers the calling run so far. Waiting calls can reject with \`AgentFailed\`, \`TimedOut\`, \`BudgetExceeded\`, \`Skipped\`, \`DuplicateCall\` or \`ModelUnavailable\`.`,
    schema: ProgramInputSchema,
    execute: ({
      name,
      args,
      prompt,
      inputFiles,
      contextFiles,
      mediaFiles,
      ...call
    }: ProgramInput) =>
      launchChildAgent({
        ...call,
        prompt: prompt ?? '',
        files: { inputFiles, contextFiles, mediaFiles },
        program: { name, args: args ?? {} },
      }),
  });
