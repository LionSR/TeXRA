/**
 * The headless approval prompts: a user question, asked one question at a
 * time, and a tool edit's bounded diff.
 *
 * Failure modes: every question after the first reads as the first (`1.`),
 * where the terminal card says which of the request's questions it is; a
 * diff line cut to the prompt's width ends on half a surrogate pair.
 */
import { describe, expect, it } from 'vitest';

import {
  buildToolEditApprovalContent,
  formatUserQuestionPrompt,
} from '@cli/runtime/approval/approvalSummaries';

describe('formatUserQuestionPrompt', () => {
  it("says which of the request's questions it asks", () => {
    const option = { label: 'Yes' };
    const payload = {
      questions: [
        {
          question: 'Keep the title?',
          options: [option, option],
          multiSelect: false,
          allowFreeText: false,
        },
        {
          question: 'Keep the abstract?',
          options: [option, option],
          multiSelect: false,
          allowFreeText: false,
        },
      ],
    };
    expect(formatUserQuestionPrompt(payload, 1)).toBe(
      '2/2 Keep the abstract?\n  1. Yes\n  2. Yes',
    );
  });
});

describe('buildToolEditApprovalContent', () => {
  it('cuts a long diff line between characters', () => {
    // The emoji straddles where a cut by UTF-16 code units falls.
    const line = `+${'a'.repeat(219)}😀${'b'.repeat(100)}`;
    const { summary } = buildToolEditApprovalContent({
      relativePath: 'intro.tex',
      sourceTool: 'edit',
      lineChanges: { added: 1, removed: 0 },
      hunks: [
        { oldStart: 1, oldLines: 0, newStart: 1, newLines: 1, lines: [line] },
      ],
    });
    expect(summary.isWellFormed()).toBe(true);
  });
});
