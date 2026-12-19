// Third-party imports
import { describe, expect, it } from 'vitest';

// Local imports
import {
  EMPTY_DRAFT,
  resolveDraft,
  restoreDraft,
  withPastedImage,
  withText,
} from '@cli/chat/tui/input/draftAttachments';

const img = (name: string) => `/p/${name}`;

describe('Draft attachments', () => {
  it('keeps literal image labels separate from pasted files on send and retry', () => {
    const literal = 'Literal [Image #1]';
    const kept = withPastedImage(withText(EMPTY_DRAFT, literal), img('a.png'));
    expect(kept.chip).toBe('[Image #2]');
    const orphaned = withPastedImage(kept.draft, img('b.png'));
    const draft = withText(orphaned.draft, `${literal} keep ${kept.chip}`);
    const { message, historyText } = resolveDraft(draft);
    expect(historyText).toBe(`${literal} keep`);
    expect(message.media).toEqual([{ path: '/p/a.png', reference: kept.chip }]);
    const retry = restoreDraft(withText(EMPTY_DRAFT, '[Image #2]'), draft);
    expect(resolveDraft(retry).message.media).toEqual([
      { path: '/p/a.png', reference: '[Image #3]' },
    ]);
  });
});
