// The shared semantic tokens and canonical controls for the document's own
// (light DOM) tree: the same sheets every component adopts for its shadow
// root, so the two trees have one definition and cannot drift.
// standalonePalette.css supplies only the --desktop-* palette and the --wa-* inputs
// these read. Imported for its effect by each renderer entry and by the
// trace viewer, which paints its light DOM with the same tokens.
//
// Adopted sheets cascade after the document's own, so the shared base goes
// in a layer: any unlayered renderer rule then refines it, whatever order
// the sheets load in.
import './standalonePalette.css';
import { css } from 'lit';
import { designTokens, visuallyHiddenStyles } from '@ui/styles';
import {
  overlineDeclarations,
  pageTitleDeclarations,
} from '@ui/styles/commonViewStyles';
import { placeholderStyles } from '@ui/wa/emptyState';
import { statusMarkStyles } from '@ui/wa/statusIcons';
import { lineChangeStatsStyles, noticeStyles } from '@ui/styles/surfaceStyles';
import { statusIndicatorStyles } from '@ui/styles/statusIndicatorStyles';
import {
  buttonStyles,
  focusRingStyles,
  formControlStyles,
  settingsRowStyles,
  truncateDeclarations,
} from '@ui/styles/controlStyles';

/** The type treatments as classes, and the bordered square a decorative icon
 *  sits in: this tree adopts sheets rather than composing rules. */
const documentClasses = css`
  .icon-surface {
    display: grid;
    place-items: center;
    flex: 0 0 auto;
    width: var(--height-control-compact);
    height: var(--height-control-compact);
    border-radius: var(--control-radius);
    background: var(--control-fill);
    color: var(--color-text-secondary);
  }

  .icon-surface wa-icon {
    width: 1em;
    min-width: 1em;
    height: 1em;
    min-height: 1em;
    font-size: var(--font-size-icon);
  }

  .overline {
    ${overlineDeclarations}
  }

  .page-title {
    ${pageTitleDeclarations}
  }

  .truncate {
    ${truncateDeclarations}
  }
`;

const shared = new CSSStyleSheet();
shared.replaceSync(
  `@layer shared {\n${[
    designTokens,
    focusRingStyles,
    buttonStyles,
    formControlStyles,
    settingsRowStyles,
    noticeStyles,
    // The status dot and the tone-* classes it reads.
    statusIndicatorStyles,
    statusMarkStyles,
    visuallyHiddenStyles,
    lineChangeStatsStyles,
    placeholderStyles,
    documentClasses,
  ]
    .map((sheet) => sheet.cssText)
    .join('\n')}\n}`,
);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, shared];
