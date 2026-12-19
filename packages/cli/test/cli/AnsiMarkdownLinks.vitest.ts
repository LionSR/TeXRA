// Third-party imports
import { renderToString } from 'ink';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Local imports - CLI transcript
import { TranscriptEntry } from '@cli/chat/tui/panes/TranscriptEntry';
import { transcriptEntryLayout } from '@cli/chat/tui/panes/transcriptEntryLayout';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { supportsTerminalHyperlinks } from '@cli/runtime/terminal/hyperlinks';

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
  it('links only the visible address in the final Ink output', () => {
    vi.stubEnv('FORCE_HYPERLINK', '1');
    const page = 'https://example.org/notes?a=1&b=2';
    const mail = 'mailto:a@example.com';
    const auto = 'https://example.com';
    const output = renderReply(
      '[notes](' + page + ')\n\n' + auto + ' and [write](' + mail + ')',
    );
    expect(output).toContain('[notes]');
    for (const url of [page, auto, mail]) {
      expect(output).toContain(OSC8 + url + ST + url + OSC8 + ST);
    }
    expect(output.split(OSC8)).toHaveLength(7);
  });

  it('leaves the full address available when links are disabled', () => {
    vi.stubEnv('FORCE_HYPERLINK', ' off ');
    const output = renderReply('[notes](https://example.org/notes)');
    expect(output).not.toContain(OSC8);
    expect(output).toContain('(https://example.org/notes)');
  });

  it('leaves paths, unsupported schemes and broken lines plain', () => {
    vi.stubEnv('FORCE_HYPERLINK', '1');
    expect(
      renderReply('[doc](./other.md) and [file](ftp://example.com)'),
    ).not.toContain(OSC8);
    expect(
      renderReply('[long](https://example.org/long-path)', 16),
    ).not.toContain(OSC8);
  });

  it('discards a hyperlink supplied in the reply itself', () => {
    vi.stubEnv('FORCE_HYPERLINK', '1');
    const raw = OSC8 + 'https://hidden.example' + ST + 'notes' + OSC8 + ST;
    const output = renderReply(raw);
    expect(output).toContain('notes');
    expect(output).not.toContain(OSC8);
  });

  it.each<[Record<string, string>, boolean]>([
    [{ TERM_PROGRAM: 'iTerm.app' }, true],
    [{ TERM: 'xterm-kitty' }, true],
    [{ WT_SESSION: '1' }, true],
    [{ TERM_PROGRAM: 'Apple_Terminal' }, false],
    [{ TERM: 'dumb' }, false],
    [{ TERM_PROGRAM: 'Apple_Terminal', FORCE_HYPERLINK: '1' }, true],
    [{ TERM_PROGRAM: 'iTerm.app', CI: '1' }, false],
  ])('detects terminal support for %o', (env, expected) => {
    expect(supportsTerminalHyperlinks((key) => env[key])).toBe(expected);
  });
});
