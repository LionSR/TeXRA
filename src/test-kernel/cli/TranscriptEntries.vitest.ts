// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports - CLI TUI rendering
import {
  isConversationTranscriptEntry,
  isRenderableTranscriptEntry,
} from '@cli/chat/tui/panes/transcriptEntries';

// Local imports - shared schemas
import { TOOL_CALL_STATUS } from '@shared/schemas';
import { toolRow } from '@shared/transcript/toolRowModel';

function tool(stageId?: string) {
  return toolRow({
    base: {
      id: 'tool',
      seqNo: 1,
      timestamp: 0,
      level: 'info',
      ...(stageId === undefined ? {} : { stageId }),
    },
    call: {},
    log: {
      status: TOOL_CALL_STATUS.COMPLETED,
      toolName: 'bash',
      input: { command: 'ls' },
      output: 'x',
    },
  });
}

describe('CLI conversation transcript entries', () => {
  it("keeps a script's calls out of the conversation while its reader keeps them", () => {
    const call = tool('script-card');
    expect(isRenderableTranscriptEntry(call)).toBe(true);
    expect(isConversationTranscriptEntry(call)).toBe(false);
    expect(isConversationTranscriptEntry(tool())).toBe(true);
  });
});
