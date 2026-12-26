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
import { designTokens, visuallyHiddenStyles } from '@ui/styles';
import {
  overlineStyles,
  pageTitleStyles,
  truncateStyles,
} from '@ui/styles/commonViewStyles';
import { placeholderStyles } from '@ui/wa/emptyState';
import { statusMarkStyles } from '@ui/wa/statusIcons';
import { lineChangeStatsStyles, noticeStyles } from '@ui/styles/surfaceStyles';
import { statusIndicatorStyles } from '@ui/styles/statusIndicatorStyles';
import {
  buttonStyles,
  focusRingStyles,
  formControlStyles,
  iconSurfaceStyles,
  settingsRowStyles,
} from '@ui/styles/controlStyles';

const shared = new CSSStyleSheet();
shared.replaceSync(
  `@layer shared {\n${[
    designTokens,
    focusRingStyles,
    buttonStyles,
    iconSurfaceStyles,
    formControlStyles,
    settingsRowStyles,
    noticeStyles,
    // The status dot and the tone-* classes it reads.
    statusIndicatorStyles,
    statusMarkStyles,
    visuallyHiddenStyles,
    lineChangeStatsStyles,
    placeholderStyles,
    overlineStyles,
    pageTitleStyles,
    truncateStyles,
  ]
    .map((sheet) => sheet.cssText)
    .join('\n')}\n}`,
);
document.adoptedStyleSheets = [...document.adoptedStyleSheets, shared];
