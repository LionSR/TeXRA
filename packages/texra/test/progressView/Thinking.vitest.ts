// A streamed thought loses the preceding thought on updates, or gets a second
// disclosure. An answer must still separate two stretches of thinking.
import { assert, expect, it } from 'vitest';
import { runViewOf, type RunView } from '@texra-ai/worldline/schemas';
import { CHILD, fanOutView } from '@test/shared/session/fanOutScenario';
import {
  mountComponent,
  useLitComponentTestDom,
} from '@test/progressView/litComponentTestUtils';

useLitComponentTestDom(async () => {
  // JSDOM lacks the Web Animations API used when the disclosure closes.
  Object.defineProperty(Element.prototype, 'animate', {
    value: () => ({ finished: Promise.resolve() }),
  });
  await import('@ui/progress/components/StageList');
});

it('keeps adjacent thoughts together through streaming and completion, but not across an answer', async () => {
  const row = (seqNo: number, full: string, streaming = false) =>
    ({
      id: String(seqNo),
      seqNo,
      timestamp: seqNo,
      level: 'info',
      kind: 'thinking',
      text: { full },
      streaming,
    }) as const;
  const first: RunView['transcript']['rows'] = [
    row(1, 'Before'),
    { ...row(2, 'Answer'), kind: 'assistant' },
    row(3, '**Heading**'),
  ];
  const agent = runViewOf(fanOutView(), CHILD);
  assert.isDefined(agent);
  const stages: RunView['transcript']['stages'] = [];
  const run = (text: string, live: boolean): RunView => ({
    ...agent,
    position: 'running',
    transcript: {
      stages,
      finalRows: live ? 3 : 4,
      rows: [...first, row(4, text, live)],
    },
  });
  const list = await mountComponent<HTMLElementTagNameMap['stage-list']>(
    'stage-list',
    { run: run('After', true) },
  );
  const cards = () =>
    Array.from(list.shadowRoot?.querySelectorAll('wa-details') ?? []);
  expect(cards()).toHaveLength(2);
  const card = cards()[1];
  expect(card.hasAttribute('open')).toBe(true);
  expect(card.textContent).toContain('Heading');
  expect(card.textContent).not.toContain('**');
  expect(card.textContent).not.toContain('Before');
  list.run = run('After update', true);
  await list.updateComplete;
  expect(cards()[1]).toBe(card);
  expect(card.textContent).toContain('After update');
  expect(card.querySelector('copy-button')?.text).toBe(
    '**Heading**\n\nAfter update',
  );
  list.run = run('After update', false);
  await list.updateComplete;
  expect(cards()[1]).toBe(card);
  expect(card.hasAttribute('open')).toBe(false);
});
