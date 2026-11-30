// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports
import { useLitComponentTestDom } from '@test/progressView/litComponentTestUtils';

// Failure mode: read-only canvas widgets (such as TerminalOutput) resolved
// theme tokens only on first mount and never refreshed when the host switched
// between light and dark mode.
describe('waColorScheme', () => {
  useLitComponentTestDom();

  it('notifies subscribers once per settled color-scheme change and respects unsubscribe', async () => {
    const { onWaColorSchemeChange, setWaColorScheme } =
      await import('@ui/wa/waColorScheme');

    setWaColorScheme(false);
    await Promise.resolve();

    let calls = 0;
    const unsubscribe = onWaColorSchemeChange(() => {
      calls += 1;
    });

    // Redundant write to the active scheme must not notify.
    setWaColorScheme(false);
    await Promise.resolve();
    expect(calls).toBe(0);

    // Flipping to dark notifies once after synchronous mutations settle.
    setWaColorScheme(true);
    expect(document.documentElement.classList.contains('wa-dark')).toBe(true);
    expect(calls).toBe(0);
    await Promise.resolve();
    expect(calls).toBe(1);

    // Rapid back-and-forth within one turn coalesces into a single refresh.
    setWaColorScheme(false);
    setWaColorScheme(true);
    await Promise.resolve();
    expect(calls).toBe(2);

    unsubscribe();
    setWaColorScheme(false);
    await Promise.resolve();
    expect(calls).toBe(2);
  });
});
