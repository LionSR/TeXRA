/**
 * Combined log styles for ProgressView Shadow DOM components.
 */

// Third-party imports
import { css } from 'lit';
import katexStyles from 'katex/dist/katex.min.css?inline';

// Shared styles
import { commonViewStyles } from '@ui/styles';
import { markdownStyles } from '@ui/styles/markdownStyles';
import { lineChangeStatsStyles } from '@ui/styles/surfaceStyles';
import { toneStyles } from '@ui/styles/toneStyles';

// Import individual style modules
import { logEntryStyles } from './logEntryStyles';
import { stageStyles } from './stageStyles';
import { codeBlockStyles } from './codeBlockStyles';
import { toolUseStyles } from './toolUseStyles';

export const katexStyleSheet = new CSSStyleSheet();
katexStyleSheet.replaceSync(katexStyles);

/** For whatever shows `renderMarkdownHtml`: without KaTeX's own sheet in the
 *  same shadow root a fraction reads as its denominator and numerator in a
 *  row. */
export const renderedMarkdownStyles = Object.freeze([
  katexStyleSheet,
  markdownStyles,
]);

/**
 * Layout styles for Shadow DOM host and child elements.
 * These ensure proper flex layout for the log display hierarchy.
 */
const layoutStyles = css`
  :host {
    display: flex;
    flex-direction: column;
    flex: 1 1 auto;
    min-height: 0;
    overflow: hidden;
    contain: layout style paint;
  }

  user-message {
    display: block;
  }
`;

/** Tool cards appear both in the transcript and inside a script stage. */
export const toolCardStyles = Object.freeze([
  commonViewStyles,
  logEntryStyles,
  codeBlockStyles,
  toolUseStyles,
  lineChangeStatsStyles,
  toneStyles,
]);

/** A message's line and the text it opens to, outside the transcript, whose
 *  own layout clips and scrolls its host. */
export const messageLineStyles = Object.freeze([
  ...toolCardStyles,
  ...renderedMarkdownStyles,
]);

/**
 * Combined log styles - includes layout and all modular styles.
 * Use this for components that need the full set of log styles.
 */
export const logStyles = Object.freeze([
  ...toolCardStyles,
  layoutStyles,
  stageStyles,
  ...renderedMarkdownStyles,
]);
