/**
 * The instruction text of the CLI's headless agent runs: terminal-run
 * guidance, the attached files, then the user's instruction.
 */
const TERMINAL_RUN_GUIDANCE =
  'This CLI run exits after your final response. Do not end by asking the user whether to perform more work; either complete the requested work now or state the exact artifacts and next command/action for a future run.';

const fileList = (
  title: string,
  files: readonly string[],
  guidance: readonly string[],
): string[] =>
  files.length === 0
    ? []
    : [
        [
          title,
          ...files.map((file) => `- ${JSON.stringify(file)}`),
          ...guidance,
        ].join('\n'),
      ];

export function formatToolUseAgentRunInstruction(init: {
  readonly inputFiles: readonly string[];
  readonly contextFiles: readonly string[];
  readonly instruction: string;
}): string {
  const files = [
    ...fileList('Primary user input files:', init.inputFiles, [
      "Treat these files as the user's task source. Read and use them before delegating work.",
      'Do not substitute unrelated workspace files for the task.',
    ]),
    ...fileList('Read-only context files:', init.contextFiles, [
      'Use these files as supporting context for the task.',
      'Do not modify them unless the user explicitly asks for edits.',
    ]),
  ];
  return [
    TERMINAL_RUN_GUIDANCE,
    ...files,
    files.length > 0 ? 'Additional user instruction:' : 'User instruction:',
    init.instruction,
  ].join('\n\n');
}
