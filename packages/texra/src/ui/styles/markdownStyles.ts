import { css, type CSSResult } from 'lit';

/** Markdown content styles for rendered markdown in log entries. */
export const markdownStyles: CSSResult = css`
  .markdown-content {
    overflow: visible;
  }

  :is(.markdown-content, .banner-content, [class^='banner-content--'])
    > :first-child {
    margin-top: 0;
  }

  :is(.markdown-content, .banner-content, [class^='banner-content--'])
    > :last-child {
    margin-bottom: 0;
  }

  .banner-content--model {
    padding: 0;
    white-space: normal;
  }

  .banner-content--model pre {
    white-space: pre-wrap;
  }

  :is(.banner-content, .banner-content--model) p {
    margin: var(--wa-space-2xs) 0;

    &:first-child {
      margin-top: 0;
    }

    &:last-child {
      margin-bottom: 0;
    }
  }

  /* Headings and running text keep to the measure; code, tables and figures
     may use the whole column. */
  .markdown-content :is(h1, h2, h3, h4, h5, h6, p, ul, ol, blockquote) {
    max-width: var(--text-measure);

    &:has(> live-view) {
      max-width: none;
    }
  }

  /* Blocks stand half a line apart. */
  .markdown-content :is(p, ul, ol, pre, blockquote, table) {
    margin: var(--wa-space-s) 0;
  }

  /* A heading stands a full line from the text above it and close to the text
     it names. Its own bottom margin cannot say the second: margins collapse
     to the larger one, which is the next block's. */
  .markdown-content :is(h1, h2, h3, h4, h5, h6) {
    color: var(--wa-color-text-normal);
    font-size: inherit;
    font-weight: var(--font-weight-semibold);
    line-height: var(--line-height-heading);
    margin: var(--wa-space-l) 0 0;

    & + :not(h1, h2, h3, h4, h5, h6) {
      margin-block-start: var(--wa-space-xs);
    }
  }

  /* Agents lean on ## and ###, so the first three levels look different. No
     heading is smaller than the text under it: from the third level down,
     weight and color mark it. */
  .markdown-content h1 {
    font-size: var(--font-size-title);
    letter-spacing: var(--letter-spacing-tight);
  }

  .markdown-content h2 {
    font-size: var(--font-size-heading);
  }

  .markdown-content :is(h4, h5, h6) {
    color: var(--color-text-secondary);
  }

  .markdown-content :is(ul, ol) {
    padding-inline-start: 1.5em;
  }

  .markdown-content li {
    & + li,
    > :is(p, ul, ol) {
      margin-block: var(--wa-space-2xs) 0;
    }
  }

  .markdown-content :is(p, ul, ol):last-child {
    margin-bottom: 0;
  }

  .markdown-content code {
    background-color: var(--wa-color-surface-lowered);
    padding: var(--wa-space-3xs) var(--wa-space-2xs);
    border-radius: var(--border-radius);
    /* Mono so paths/flags/identifiers stay distinct from prose; 0.9em
       compensates for mono's larger x-height against body text. */
    font-family: var(--wa-font-family-mono);
    font-size: 0.9em;
  }

  .markdown-content pre {
    padding: var(--wa-space-xs) var(--wa-space-s);
    border-radius: var(--border-radius);
    background-color: var(--wa-color-surface-lowered);
    overflow-x: auto;
  }

  .markdown-content pre code {
    background-color: transparent;
    padding: 0;
    display: block;
    font-size: var(--wa-editor-font-size);
    line-height: var(--line-height-normal);
  }

  .markdown-content .latex-ref {
    font-family: var(--font-family);
    color: var(--wa-color-symbol-keyword);
  }

  /* Radius only — the ring comes from focusRingStyles. */
  .markdown-content .latex-ref:focus-visible {
    border-radius: var(--border-radius);
  }

  /* Links in prose underline at rest — link hue alone is not a reliable
     3:1 separation from surrounding text across host themes. */
  .markdown-content a {
    color: var(--color-text-link);
    text-decoration: underline;
  }

  .markdown-content blockquote {
    border-inline-start: var(--border-medium) solid var(--color-border);
    padding-inline-start: var(--wa-space-s);
    color: var(--color-text-secondary);
  }

  .markdown-content table {
    border-collapse: collapse;
    width: 100%;
    font-variant-numeric: tabular-nums;

    :is(th, td) {
      border-block-end: var(--border-thin) solid var(--color-border);
      padding: var(--wa-space-2xs) var(--wa-space-s);
    }

    th {
      font-weight: var(--font-weight-semibold);
      text-align: start;
    }
  }

  .markdown-content img {
    max-width: 100%;
    border-radius: var(--border-radius);
    outline: var(--border-thin) solid var(--color-border);
    outline-offset: calc(-1 * var(--border-thin));
  }

  .markdown-content strong {
    color: var(--wa-color-text-normal);
    font-weight: var(--font-weight-semibold);
  }

  .markdown-content hr {
    margin: var(--wa-space-m) 0;
    height: var(--border-thin);
    background-color: var(--color-border);
    border: none;
  }
`;
