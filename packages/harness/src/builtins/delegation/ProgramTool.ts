/**
 * The `program` tool: start a program (one a plugin registers or carries,
 * or one the agent wrote for itself) by name as a child of the calling run.
 * The child is a run opened on the program (`AgentConfig.script` of kind
 * `program`), launched through the same core as `subagent`
 * (`launchChildAgent`): one proposal, one reuse key, one awaited or
 * background child. A model that wants a conversation calls `subagent`
 * instead.
 */
import { Schema } from 'effect';

import { PROGRAMS_DIRECTORY } from '@common/plugins/pluginPrograms';
import { programLines } from '@agent/prompt/PromptBuilder';
import type { PluginToolServices } from '@tools/toolServices';
import { OWN_PROGRAM_PREFIX, PROGRAM_TOOL_NAME } from '@shared/schemas';
import { defineTool, type DefinedTool } from '@tools/core/definition';
import { optionalInput } from '@tools/core/inputSchema';

import { ChildReturnsSchema } from '@agent/runtime/delegation/agentChild';
import { launchChildAgent } from './AgentTool';
import {
  CALL_FIELDS,
  CHILD_REJECTIONS,
  CHILD_TIMING,
  fileList,
} from '@agent/runtime/delegation/inputFields';

const ProgramInputSchema = Schema.Struct({
  name: Schema.String.check(Schema.isMinLength(1)).annotate({
    description: 'The program to start, by its name.',
  }),
  prompt: optionalInput(
    Schema.String,
    'Plain-prose instructions for the program, such as what to change, which point of view to use, and what to keep. Omit to run the program as written.',
  ),
  inputFiles: fileList('The files it works on.'),
  contextFiles: fileList(
    'Read-only context (guidance, references, style files). Say in the prompt what each is for.',
  ),
  mediaFiles: fileList('Images, figures, PDFs or audio.'),
  args: optionalInput(
    Schema.Record(Schema.String, Schema.Json),
    "Program-specific arguments, keyed by the names in the program's description.",
  ),
  ...CALL_FIELDS,
});
type ProgramInput = typeof ProgramInputSchema.Type;

const DESCRIPTION = `Run a named program as a child of this run. A program is a fixed procedure shipped by a plugin or written by you that operates on the files you pass.

When your instructions list a project memory folder, writing \`${PROGRAMS_DIRECTORY}/<name>.js\` inside it defines \`${OWN_PROGRAM_PREFIX}:<name>\` starting on your next step and in later conversations for this project. Start the file with quoted literals \`export const description = '...';\` and \`export const uses = ['...'];\` for the tools it can call. Its \`export default async (args, { instruction, inputFiles, contextFiles, mediaFiles }) => { ... }\` calls those tools like a script and returns the result.

In a script, \`await program(name, opts)\` waits for the result. ${CHILD_TIMING}

\`cost\` covers the program and \`spent\` covers the calling run so far. ${CHILD_REJECTIONS} A script's completed call is reused for the same name, arguments and files while the program's code is unchanged; once it changed, the call rejects with \`StaleResult\` and a new \`id\` runs the program again.`;

export const ProgramTool: DefinedTool<ProgramInput, PluginToolServices> =
  defineTool({
    name: PROGRAM_TOOL_NAME,
    requiresApproval: 'inBody',
    lane: 'own',
    scriptGlobal: { positional: 'name' },
    returns: ChildReturnsSchema,
    description: DESCRIPTION,
    // Where the run has the script tool, its description lists the programs
    // and this declaration is not sent.
    describe: (_declared, _modules, programs) =>
      programs.length === 0
        ? DESCRIPTION
        : `${DESCRIPTION}\n\nPrograms:\n${programLines(programs)}`,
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
