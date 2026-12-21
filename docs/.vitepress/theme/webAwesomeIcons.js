// Web Awesome icon registration for the VitePress site.
//
// Separate from the shared TypeScript registration because the statically
// built VitePress site cannot import the application boundary and supports a
// wider codicon-style alias vocabulary for markdown ergonomics, e.g.
// <wa-icon library="texra" name="sparkle"></wa-icon>.
//
// Imported from ./index.js for its side effects (calls registerIconLibrary
// once per page load).

import { faArrowUp } from '@fortawesome/free-solid-svg-icons/faArrowUp';
import { faChevronDown } from '@fortawesome/free-solid-svg-icons/faChevronDown';
import { faCodeCompare } from '@fortawesome/free-solid-svg-icons/faCodeCompare';
import { faComments } from '@fortawesome/free-solid-svg-icons/faComments';
import { faCopy } from '@fortawesome/free-solid-svg-icons/faCopy';
import { faDiagramProject } from '@fortawesome/free-solid-svg-icons/faDiagramProject';
import { faFilePdf } from '@fortawesome/free-solid-svg-icons/faFilePdf';
import { faPlus } from '@fortawesome/free-solid-svg-icons/faPlus';
import { faWrench } from '@fortawesome/free-solid-svg-icons/faWrench';
import { registerIconLibrary } from '@awesome.me/webawesome/dist/components/icon/library.js';

export const TEXRA_ICON_LIBRARY = 'texra';

function iconSvg(iconDefinition) {
  const [width, height, , , svgPathData] = iconDefinition.icon;
  const paths = Array.isArray(svgPathData)
    ? svgPathData
        .map((path) => `<path fill="currentColor" d="${path}"/>`)
        .join('')
    : `<path fill="currentColor" d="${svgPathData}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${paths}</svg>`;
}

// Canonical Font Awesome names. Use these directly when adding new icons.
const icons = {
  'arrow-up': faArrowUp,
  'chevron-down': faChevronDown,
  'code-compare': faCodeCompare,
  comments: faComments,
  copy: faCopy,
  'diagram-project': faDiagramProject,
  'file-pdf': faFilePdf,
  plus: faPlus,
  wrench: faWrench,
};

// Codicon-name aliases. Lets markdown keep using familiar codicon names
// (e.g. <wa-icon name="warning">) while resolving to the closest Font Awesome
// glyph in the registry above. Docs-site-only: there is no repo-wide
// codicon-alias table left to mirror (src/shared/wa/webAwesomeIcons.ts
// resolves IconName directly, not codicon names).
const CODICON_ALIASES = {
  diff: 'code-compare',
};

let isRegistered = false;

function dataUri(svg) {
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function resolveIcon(name) {
  const aliased = CODICON_ALIASES[name];
  const canonical = aliased ?? name;
  return icons[canonical];
}

export function registerTeXRAWebAwesomeIcons() {
  if (isRegistered) return;

  registerIconLibrary(TEXRA_ICON_LIBRARY, {
    resolver(name) {
      const icon = resolveIcon(name);
      return icon ? dataUri(iconSvg(icon)) : '';
    },
  });
  isRegistered = true;
}
