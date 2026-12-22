// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports - CLI TUI rendering
import type { ToolCallLog } from '@texra-ai/worldline/schemas';
import { toolUseDisplayLines } from '@cli/chat/tui/panes/toolRenderers';

// Local imports - shared schemas
import { TOOL_CALL_STATUS } from '@shared/schemas';
import { toolRow } from '@shared/transcript/toolRowModel';
import type { ToolRow } from '@texra-ai/worldline/transcript';

function toolUse(
  toolName: string,
  input: unknown,
  overrides: Partial<ToolCallLog> = {},
): ToolRow {
  const log: ToolCallLog = {
    status: TOOL_CALL_STATUS.COMPLETED,
    toolName,
    input,
    ...overrides,
  };
  return toolRow({
    base: {
      id: `tool-${toolName}`,
      seqNo: 1,
      timestamp: 0,
      level: 'info',
    },
    call: {},
    log,
  });
}

describe('CLI tool display lines', () => {
  it('paints producer text terminal-safe: no escapes, tabs expanded', () => {
    const command = `echo \u001b]0;title\u0007done`;
    const entry = toolUse(
      'bash',
      { command },
      {
        summary: command,
        output: `\u001b[2Jcleared\tcol\rsplit\nkey`,
      },
    );

    const lines = toolUseDisplayLines(entry, 80);
    const painted = lines.join('\n');
    expect(painted).not.toContain('\u001b');
    expect(painted).not.toContain('\u0007');
    expect(painted).not.toContain('\t');
    // `\r` is a line break counted before the elision budget, not after.
    expect(lines).toContain('  split');
  });

  it('shows no diff for a failed edit, and keeps the one a person declined', () => {
    const edit = (failure: { error: string; userInstruction?: string }) =>
      toolUse(
        'edit_file',
        { path: 'main.tex', old_str: 'a', new_str: 'b' },
        {
          status: TOOL_CALL_STATUS.FAILED,
          result: { status: 'error', ...failure },
        },
      ).model.sections.map(({ kind }) => kind);

    expect(edit({ error: 'old_str was not found.' })).not.toContain('diff');
    expect(
      edit({ error: 'Declined.', userInstruction: 'Keep the first line.' }),
    ).toContain('diff');
  });
});
