// A streamed thought loses the preceding thought on updates, or gets a second
// disclosure. An answer or stage must still separate two stretches. Live
// headings can end with Markdown's two spaces before the line break.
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

it('keeps live thoughts together until an answer or stage, preserving Markdown for Copy', async () => {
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
    row(3, 'Before stage'),
    row(5, '**Heading**  \nDetail'),
  ];
  const agent = runViewOf(fanOutView(), CHILD);
  assert.isDefined(agent);
  // A repeated call keeps its existing row when it opens a stage.
  const stages: RunView['transcript']['stages'] = [
    { id: 'script', seqNo: 4, name: 'Script', startTime: 4, end: null },
  ];
  const run = (text: string, live: boolean): RunView => ({
    ...agent,
    position: 'running',
    transcript: {
      stages,
      finalRows: live ? 4 : 5,
      rows: [...first, row(6, text, live)],
    },
  });
  const list = await mountComponent<HTMLElementTagNameMap['stage-list']>(
    'stage-list',
    { run: run('After', true), controls: new Map() },
  );
  const cards = () =>
    Array.from(
      list.shadowRoot?.querySelectorAll('wa-details:not(.stage)') ?? [],
    );
  expect(cards()).toHaveLength(3);
  const card = cards()[2];
  expect(card.hasAttribute('open')).toBe(true);
  expect(card.textContent).toContain('Heading');
  expect(card.textContent).not.toContain('**');
  expect(card.textContent).not.toContain('Before');
  list.run = run('After update', true);
  await list.updateComplete;
  expect(cards()[2]).toBe(card);
  expect(card.textContent).toContain('After update');
  expect(card.querySelector('copy-button')?.text).toBe(
    '**Heading**  \nDetail\n\nAfter update',
  );
  list.run = run('After update', false);
  await list.updateComplete;
  expect(cards()[2]).toBe(card);
  expect(card.hasAttribute('open')).toBe(false);
});
