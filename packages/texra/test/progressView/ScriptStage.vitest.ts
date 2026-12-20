import { assert, expect, it } from 'vitest';

import { runViewOf } from '@texra-ai/worldline/schemas';
import { ROOT, fanOutView } from '@test/shared/session/fanOutScenario';
import {
  mountComponent,
  useLitComponentTestDom,
} from '@test/progressView/litComponentTestUtils';

useLitComponentTestDom(async () => {
  Object.defineProperty(Element.prototype, 'animate', {
    value: () => ({ finished: Promise.resolve() }),
  });
  await import('@ui/progress/components/StageList');
});

it('keeps script calls collapsed until their disclosure is enabled', async () => {
  const { Signal } = await import('@lit-labs/signals');
  const view = fanOutView();
  const run = runViewOf(view.listing, ROOT);
  assert.isDefined(run);
  const list = await mountComponent<HTMLElementTagNameMap['stage-list']>(
    'stage-list',
    {
      run,
      snapshots: new Signal.State(view),
      controls: new Map(),
      tools: { icons: {}, terminalOutput: [] },
    },
  );
  const disclosure = list.shadowRoot?.querySelector('wa-details.script-calls');
  if (disclosure == null) throw new Error('Missing script call disclosure');
  expect(disclosure.textContent?.replace(/\s+/g, ' ')).toContain('1 call');
  expect(disclosure.hasAttribute('open')).toBe(false);
  expect(list.shadowRoot?.querySelector('script-stage')).toBeNull();

  let action: unknown;
  list.addEventListener('surface-action', (event) => {
    action = (event as CustomEvent).detail;
  });
  disclosure.dispatchEvent(
    new Event('wa-show', { bubbles: true, composed: true }),
  );
  expect(action).toEqual({
    kind: 'group',
    runId: ROOT,
    key: 'script-card',
    expanded: true,
  });

  list.controls = new Map([
    [
      ROOT,
      {
        expanded: undefined,
        disclosures: new Map([['script-card', true]]),
        seen: undefined,
        rejected: undefined,
      },
    ],
  ]);
  list.requestUpdate();
  await list.updateComplete;
  expect(list.shadowRoot?.querySelector('script-stage')).not.toBeNull();
});
