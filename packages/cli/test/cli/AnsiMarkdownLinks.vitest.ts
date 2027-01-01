// Third-party imports
import { renderToString } from 'ink';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Local imports - CLI transcript
import { TranscriptEntry } from '@cli/chat/tui/panes/TranscriptEntry';
import { transcriptEntryLayout } from '@cli/chat/tui/panes/transcriptEntryLayout';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';

const OSC8 = '\u001b]8;;';
const ST = '\u001b\\';

function renderReply(full: string, width = 80): string {
  const entry: TranscriptRow = {
    id: 'reply',
    seqNo: 0,
    timestamp: 0,
    level: 'info',
    kind: 'assistant',
    streaming: false,
    text: { full },
  };
  const layout = transcriptEntryLayout(entry, { mode: 'printed', width });
  return renderToString(createElement(TranscriptEntry, { entry, layout }), {
    columns: width,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('CLI markdown hyperlinks', () => {
  it('discards a hyperlink supplied in the reply itself', () => {
    vi.stubEnv('FORCE_HYPERLINK', '1');
    const raw = OSC8 + 'https://hidden.example' + ST + 'notes' + OSC8 + ST;
    const output = renderReply(raw);
    expect(output).toContain('notes');
    expect(output).not.toContain(OSC8);
  });
});
