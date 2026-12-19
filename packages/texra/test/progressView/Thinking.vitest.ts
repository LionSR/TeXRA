// A streamed thought loses the preceding thought on updates, or gets a second
// disclosure. An answer or stage must still separate two stretches. Live
// headings can end with Markdown's two spaces before the line break.
import { HashMap } from 'effect';
import { assert, expect, it } from 'vitest';
import {
  runViewOf,
  type SessionView,
  type TranscriptView,
} from '@texra-ai/worldline/schemas';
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
  const first: TranscriptView['rows'] = [
    row(1, 'Before'),
    { ...row(2, 'Answer'), kind: 'assistant' },
    row(3, 'Before stage'),
    row(5, '**Heading**  \nDetail'),
  ];
  const { Signal } = await import('@lit-labs/signals');
  const view = fanOutView();
  const run = runViewOf(view.listing, CHILD);
  assert.isDefined(run);
  const agent = { ...run, position: 'running' as const };
  const listing = {
    ...view.listing,
    runs: HashMap.set(view.listing.runs, CHILD, agent),
  };
  // A repeated call keeps its existing row when it opens a stage.
  const stages: TranscriptView['stages'] = [
    { id: 'script', seqNo: 4, name: 'Script', startTime: 4, end: null },
  ];
  const snapshot = (text: string, live: boolean): SessionView => ({
    ...view,
    listing,
    transcripts: HashMap.set(view.transcripts, CHILD, {
      stages,
      finalRows: live ? 4 : 5,
      rows: [...first, row(6, text, live)],
    }),
  });
  const snapshots = new Signal.State<SessionView | null>(
    snapshot('After', true),
  );
  const list = await mountComponent<HTMLElementTagNameMap['stage-list']>(
    'stage-list',
    { run: agent, snapshots, controls: new Map() },
  );
  const cards = () =>
    Array.from(
      list.shadowRoot?.querySelectorAll('wa-details:not(.stage)') ?? [],
    );
  expect(cards()).toHaveLength(3);
  const card = cards()[2];
  expect(card.hasAttribute('open')).toBe(true);
  expect(card.querySelector('strong')?.textContent).toBe('Heading');
  expect(card.textContent).not.toContain('**');
  expect(card.textContent).not.toContain('Before');
  snapshots.set(snapshot('After update', true));
  await list.updateComplete;
  expect(cards()[2]).toBe(card);
  expect(card.textContent).toContain('After update');
  expect(card.querySelector('copy-button')?.text).toBe(
    '**Heading**  \nDetail\n\nAfter update',
  );
  // A blank line in a long fenced example does not end the code block.
  const example = 'x'.repeat(2100) + '\n\n**literal**';
  snapshots.set(snapshot('~~~\n' + example + '\n~~~', true));
  await list.updateComplete;
  expect(card.querySelector('pre code')?.textContent?.trimEnd()).toBe(example);
  snapshots.set(snapshot('After update', false));
  await list.updateComplete;
  expect(cards()[2]).toBe(card);
  expect(card.hasAttribute('open')).toBe(false);
});
