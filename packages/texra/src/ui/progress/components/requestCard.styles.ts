/**
 * CSS for the card a run's questions render as (`UserQuestionPanel`):
 * `.request-card` with its `__ask`, `__details`, `__actions` and `__note`
 * parts. The common surface frame owns padding, borders, radius and
 * background.
 */

import { css, type CSSResult } from 'lit';
import { panelFrameStyles } from '@ui/styles/surfaceStyles';
import { growingTextareaDeclarations } from '@ui/styles/controlStyles';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

export const requestCardStyles: CSSResult = css`
  :host {
    display: block;
    box-sizing: border-box;
    min-width: 0;
    max-width: 100%;
  }

  .request-card {
    ${panelFrameStyles}
    display: flex;
    flex-direction: column;
    gap: var(--panel-gap);
    position: relative;
    max-width: 100%;
    padding: var(--wa-space-s);
    /* The composer's surface and edge: a request is answered where a
       message is written. */
    border-color: var(--wa-form-control-border-color);
    background: var(--wa-form-control-background-color);
  }

  /* The ask is the card's heading: one sentence naming what the agent
     wants. The h3 reset keeps it at body size. */
  .request-card__ask {
    margin: 0;
    font: inherit;
    font-weight: var(--font-weight-semibold);
    color: var(--wa-color-text-normal);
    line-height: var(--line-height-normal);
    overflow-wrap: anywhere;
  }

  /* The dock scrolls rather than this body. */
  .request-card__details {
    display: flex;
    flex-direction: column;
    gap: var(--panel-gap);
  }

  /* The quoted context an agent attaches to a question. */
  .request-card__context {
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    border-radius: var(--border-radius);
    background: var(--wa-color-surface-lowered);
    ${detailTextDeclarations}
    line-height: var(--line-height-normal);
  }

  .request-card__actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--wa-space-xs);
    min-width: 0;
    max-width: 100%;
    /* Pinned under the details so the buttons stay visible while long
       content scrolls. */
    flex: 0 0 auto;
    position: sticky;
    inset-block-end: 0;
    z-index: var(--layer-sticky);
    margin-block-start: auto;
    padding-block-start: var(--wa-space-2xs);
    background: inherit;
  }

  .request-card__actions > * {
    min-width: 0;
    max-width: 100%;
  }

  /* Buttons hug their label and wrap to the next row rather than clip. */
  .request-card__actions .action-button {
    flex: 0 1 auto;
    min-width: auto;
    max-width: min(16rem, 100%);
  }

  .request-card__actions wa-button[data-action='note']::part(base) {
    color: var(--color-text-secondary);
  }

  /* Prose note, same sizing contract as the progress composer: rest at two
     lines, grow with content, keep a vertical drag handle. */
  .request-card__note {
    display: block;
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    --textarea-min-height: calc(2lh + var(--wa-space-xs) + var(--wa-space-3xs));
    --textarea-max-height: clamp(var(--textarea-min-height), 24vh, 10rem);
  }

  .request-card__note::part(textarea-wrapper),
  .request-card__note::part(base) {
    align-items: start;
    min-height: var(--textarea-min-height);
  }

  .request-card__note::part(textarea) {
    ${growingTextareaDeclarations}
    width: 100%;
    padding: var(--wa-space-xs) var(--wa-space-s) var(--wa-space-3xs);
    font-family: var(--font-family);
    font-size: var(--font-size);
    line-height: var(--line-height-normal);
  }
`;
