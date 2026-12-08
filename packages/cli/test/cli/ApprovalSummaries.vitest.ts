/**
 * The headless prompt for a user question, asked one question at a time.
 *
 * Failure mode: every question after the first reads as the first (`1.`),
 * where the terminal card says which of the request's questions it is.
 */
import { describe, expect, it } from 'vitest';

import { formatUserQuestionPrompt } from '@cli/runtime/approval/approvalSummaries';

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
