// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports - CLI TUI rendering
import type { ToolCallLog } from '@texra-ai/worldline/schemas';
import {
  advanceScrollback,
  EMPTY_SCROLLBACK,
} from '@cli/chat/tui/panes/staticTranscriptRing';
import { readerEntryLines } from '@cli/chat/tui/panes/transcriptEntryLayout';
import {
  toolUseDisplayLines,
  toolUseStyledLines,
} from '@cli/chat/tui/panes/toolRenderers';
import { COLOR_BORDER } from '@cli/tui/ui/colors';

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

    const lines = toolUseDisplayLines(entry, { width: 80 });
    const painted = lines.join('\n');
    expect(painted).not.toContain('\u001b');
    expect(painted).not.toContain('\u0007');
    expect(painted).not.toContain('\t');
    // `\r` is a line break counted before the elision budget, not after.
    expect(lines).toContain('  split');
  });

  it('paints a one-line range as its line', () => {
    const lines = toolUseDisplayLines(
      toolUse('read_file', { path: 'main.tex', range: [5, 5] }),
    );
    expect(lines.join('\n')).toContain('main.tex:5');
    expect(lines.join('\n')).not.toContain(':5-5');
  });

  it('keeps script details in the reader and ordinary tools in scrollback', () => {
    const script = toolUse('script', {
      code: 'const answer = 42;\nreturn answer;',
      title: 'Compute answer',
    });
    const scriptCall: ToolRow = {
      ...toolUse(
        'bash',
        { command: 'echo nested' },
        { output: 'nested output line' },
      ),
      stageId: script.id,
    };
    const rows = [
      script,
      scriptCall,
      toolUse('read_file', { path: 'main.tex' }),
    ];
    const { items } = advanceScrollback(EMPTY_SCROLLBACK, {
      processFacts: {
        cwd: '/project',
        version: '1',
        approvalPolicy: () => 'ask',
      },
      identityLine: 'TeXRA',
      width: 80,
      source: {
        base: undefined,
        notices: undefined,
        working: false,
        length: rows.length,
        finalRows: rows.length,
        prefix: rows.length,
        rowAt: (i) => rows[i],
      },
    });
    const printed = items
      .flatMap((item) => (item.kind === 'entry' ? item.layout.lines : []))
      .join('\n');
    expect(printed).toContain('Compute answer');
    expect(printed).toContain('main.tex');
    expect(printed).toContain('echo nested');
    expect(printed).not.toContain('const answer');
    expect(printed).not.toContain('nested output line');
    const callLines = toolUseDisplayLines(scriptCall, { width: 80 });
    expect(callLines).toHaveLength(1);
    expect(callLines[0]).toMatch(/^\s+● bash/);
    const reader = rows.flatMap((row) => readerEntryLines(row, 80)).join('\n');
    expect(reader).toContain('const answer = 42');
    expect(reader).toContain('echo nested');
    expect(reader).toContain('nested output line');
  });

  it("does not paint the user's own rejection as an error", () => {
    const [header] = toolUseStyledLines(
      toolUse(
        'bash',
        { command: 'rm -rf build' },
        {
          status: TOOL_CALL_STATUS.FAILED,
          result: {
            status: 'error',
            error: 'Rejected by user',
            userInstruction: 'keep the build folder',
          },
        },
      ),
    );
    const dot = header?.kind === 'row' ? header.spans[0] : undefined;
    expect(dot?.color).toBe(COLOR_BORDER);
  });
});
