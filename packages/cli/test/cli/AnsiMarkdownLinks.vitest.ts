import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderAnsiMarkdown } from '@cli/chat/tui/render/ansiMarkdown';
import {
  hyperlinkUri,
  supportsTerminalHyperlinks,
} from '@cli/runtime/terminal/hyperlinks';

const OSC8_OPEN = (url: string): string => `\u001b]8;;${url}\u001b\\`;
const OSC8_CLOSE = '\u001b]8;;\u001b\\';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('CLI markdown hyperlinks', () => {
  it('wraps an explicit markdown link in OSC 8 on a capable terminal', () => {
    vi.stubEnv('FORCE_HYPERLINK', '1');
    const lines = renderAnsiMarkdown(
      '[OpenAI](https://openai.com)',
      80,
    ).lines.join('\n');
    expect(lines).toContain(OSC8_OPEN('https://openai.com'));
    expect(lines).toContain(OSC8_CLOSE);
    expect(lines).toContain('[OpenAI]');
  });

  it('wraps a bare autolink in OSC 8 too', () => {
    vi.stubEnv('FORCE_HYPERLINK', '1');
    const lines = renderAnsiMarkdown('https://example.com', 80).lines.join(
      '\n',
    );
    expect(lines).toContain(OSC8_OPEN('https://example.com'));
    expect(lines).toContain(OSC8_CLOSE);
  });

  it('leaves links plain when the terminal cannot render OSC 8', () => {
    vi.stubEnv('FORCE_HYPERLINK', '0');
    const lines = renderAnsiMarkdown(
      '[OpenAI](https://openai.com)',
      80,
    ).lines.join('\n');
    expect(lines).not.toContain('\u001b]8;');
    expect(lines).toContain('(https://openai.com)');
  });

  it('does not wrap a relative path as a hyperlink', () => {
    vi.stubEnv('FORCE_HYPERLINK', '1');
    const lines = renderAnsiMarkdown('[doc](./other.md)', 80).lines.join('\n');
    expect(lines).not.toContain('\u001b]8;');
  });

  it('detects known terminals and honors FORCE_HYPERLINK', () => {
    const env =
      (values: Record<string, string>) =>
      (key: string): string | undefined =>
        values[key];
    expect(supportsTerminalHyperlinks(env({ TERM_PROGRAM: 'iTerm.app' }))).toBe(
      true,
    );
    expect(supportsTerminalHyperlinks(env({ TERM: 'xterm-kitty' }))).toBe(true);
    expect(supportsTerminalHyperlinks(env({ WT_SESSION: '1' }))).toBe(true);
    expect(
      supportsTerminalHyperlinks(env({ TERM_PROGRAM: 'Apple_Terminal' })),
    ).toBe(false);
    expect(supportsTerminalHyperlinks(env({ TERM: 'dumb' }))).toBe(false);
    expect(
      supportsTerminalHyperlinks(
        env({ TERM_PROGRAM: 'Apple_Terminal', FORCE_HYPERLINK: '1' }),
      ),
    ).toBe(true);
    expect(
      supportsTerminalHyperlinks(env({ TERM_PROGRAM: 'iTerm.app', CI: '1' })),
    ).toBe(false);
  });
});

describe('OSC 8 URI safety', () => {
  it('strips control characters that would end the OSC string early', () => {
    const uri = hyperlinkUri('https://example.com/\u0007\u001b]0;x');
    expect(uri).toBe('https://example.com/]0;x');
    expect(uri).not.toContain('\u0007');
    expect(uri).not.toContain('\u001b');
  });

  it('accepts only absolute web and mail targets', () => {
    expect(hyperlinkUri('mailto:a@example.com')).toBe('mailto:a@example.com');
    expect(hyperlinkUri('./relative.md')).toBeUndefined();
    expect(hyperlinkUri('javascript:alert(1)')).toBeUndefined();
  });
});
