// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports
import { formatDelivery } from '@agent/runtime/deliveryEnvelope';
import { headTail } from '@utils/text/appendTail';
import type { ProcessExit } from '@shared/schemas';
import { BACKGROUND_OUTPUT, bashResultDelivery } from '@tools/bashDelivery';

// formatDelivery is the one renderer of every child-run delivery: the
// native subagent path, the background-bash path, workflow scripts, and the
// agent-CLI tools (codex.ts, claudeAgent.ts).

describe('formatDelivery', () => {
  it('escapes attrs and text and words the wall time', () => {
    const xml = formatDelivery({
      family: 'codex',
      runId: 'a&b"<c',
      attributes: [
        { name: 'prompt', value: 'fix <&">' },
        { name: 'thread-id', value: '<id&"' },
      ],
      wallTimeMs: 100,
      response: 'a < b & c "q"',
    });
    // id and attributes are attribute-escaped (&, ", < — not >).
    expect(xml).toContain(
      '<codex-result id="a&amp;b&quot;&lt;c" prompt="fix &lt;&amp;&quot;>" thread-id="&lt;id&amp;&quot;">',
    );
    expect(xml).toContain('<wall-time>0.1s</wall-time>');
    // response is text-escaped (&, < — quotes left intact)
    expect(xml).toContain('<response>a &lt; b &amp; c "q"</response>');
  });
});

describe('bashResultDelivery', () => {
  it('shows each character once when a stream just outgrows the tail window', () => {
    // Past the tail window and under head plus tail: nothing is elided, and
    // the head and the preview together are the stream.
    const text = `${'a'.repeat(BACKGROUND_OUTPUT.head)}${'b'.repeat(BACKGROUND_OUTPUT.tail - 500)}`;
    const stdout = headTail(BACKGROUND_OUTPUT);
    stdout.append(text);
    const delivery = bashResultDelivery(
      'run',
      { command: 'make' },
      1,
      { code: 0 } as ProcessExit,
      { stdout, stderr: headTail(BACKGROUND_OUTPUT) },
    );
    expect(delivery.lines).toEqual([
      `<output-head>${'a'.repeat(BACKGROUND_OUTPUT.head)}</output-head>`,
      `<output-preview>${'b'.repeat(BACKGROUND_OUTPUT.tail - 500)}</output-preview>`,
    ]);
  });
});
