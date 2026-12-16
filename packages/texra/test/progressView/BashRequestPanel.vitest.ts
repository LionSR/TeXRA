// Third-party imports
import { assert, describe, expect, it } from 'vitest';

// Local imports
import {
  applySurfaceAction,
  emptySurface,
  type SurfaceAction,
} from '@texra/shared/session/surface';
import type { BashRequestPanel } from '@ui/progress/components/BashRequestPanel';
import {
  mountComponent,
  useLitComponentTestDom,
} from '@test/progressView/litComponentTestUtils';
import type { RunId, RuntimeCommand } from '@texra-ai/worldline/schemas';

// Every card shares one action row (BaseRequestPanel); the bash card is where
// it guards the most, so these pin the row's keys here.
describe('bash-request-panel', () => {
  useLitComponentTestDom(
    () => import('@ui/progress/components/BashRequestPanel'),
  );

  it('rejects on one "n", sends an opened note with it, and never answers on Escape', async () => {
    const element = await mountComponent<BashRequestPanel>(
      'bash-request-panel',
      {
        request: {
          // cast: a fixture run id; the panel only echoes it in its answer.
          runId: 'run-1' as RunId,
          requestId: 'bash-request-1',
          payload: { kind: 'bash', data: { command: 'echo hi' } },
          answeredBy: 'person',
        },
      },
    );
    // The note is the card's draft on the surface, which the root applies.
    let surface = emptySurface('session-1');
    element.addEventListener('surface-action', (event) => {
      // cast: the panel dispatches `surface-action` as a CustomEvent of an action.
      const action = (event as CustomEvent<SurfaceAction>).detail;
      surface = applySurfaceAction(surface, action);
      element.draft =
        surface.requestDrafts.get(element.request.requestId) ?? {};
    });
    // The panel answers through the shell's `runtime-request` event.
    const actions: RuntimeCommand[] = [];
    element.addEventListener('runtime-request', (event) => {
      // cast: the panel dispatches `runtime-request` as a CustomEvent of a request.
      actions.push((event as CustomEvent<RuntimeCommand>).detail);
    });

    expect(element.handleKeyboardShortcut('escape')).toBe(false);
    element.shadowRoot
      ?.querySelector<HTMLElement>('wa-button[data-action="note"]')
      ?.click();
    await element.updateComplete;
    const note = element.shadowRoot?.querySelector<
      HTMLElement & { value: string }
    >('[data-note-input]');
    assert.exists(note);
    note.value = '  use latexmk instead  ';
    note.dispatchEvent(new Event('input'));
    await element.updateComplete;
    // With the note open, "a" must not grant, and Escape closes the note only.
    expect(element.handleKeyboardShortcut('a')).toBe(false);
    expect(actions).toEqual([]);

    expect(element.handleKeyboardShortcut('n')).toBe(true);
    expect(actions).toEqual([
      {
        kind: 'request.decide',
        runId: 'run-1',
        requestId: 'bash-request-1',
        decision: { action: 'reject', feedback: 'use latexmk instead' },
      },
    ]);
  });
});
