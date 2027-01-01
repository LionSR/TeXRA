/** The sheets that what a formatter draws needs in its shadow root. */

// Third-party imports
import katexStyles from 'katex/dist/katex.min.css?inline';

// Shared styles
import { commonViewStyles } from '@ui/styles';
import { markdownStyles } from '@ui/styles/markdownStyles';
import { lineChangeStatsStyles } from '@ui/styles/surfaceStyles';
import { toneStyles } from '@ui/styles/toneStyles';

// Import individual style modules
import { logEntryStyles } from './logEntryStyles';
import { codeBlockStyles } from './codeBlockStyles';
import { toolUseStyles } from './toolUseStyles';

const katexStyleSheet = new CSSStyleSheet();
katexStyleSheet.replaceSync(katexStyles);

/** For whatever shows `renderMarkdownHtml`: without KaTeX's own sheet in the
 *  same shadow root a fraction reads as its denominator and numerator in a
 *  row. */
export const renderedMarkdownStyles = Object.freeze([
  katexStyleSheet,
  markdownStyles,
]);

/** Tool cards appear both in the transcript and inside a script stage. */
export const toolCardStyles = Object.freeze([
  commonViewStyles,
  logEntryStyles,
  codeBlockStyles,
  toolUseStyles,
  lineChangeStatsStyles,
  toneStyles,
]);

/** A message's line and the text it opens to. */
export const messageLineStyles = Object.freeze([
  ...toolCardStyles,
  ...renderedMarkdownStyles,
]);
