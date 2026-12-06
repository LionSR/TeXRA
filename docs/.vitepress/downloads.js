// Single source of truth for TeXRA Desktop installer download links shown across
// the website (landing hero, bottom CTA, Desktop guide, and Installation guide).
// Update this entry when a new desktop release is published; sizes are SI
// decimal megabytes (bytes / 1e6, rounded) to match macOS Finder & browser UIs.
const TAG = 'desktop-v1.0.0-preview.6';
const VERSION = '1.0.0-preview.6';
const DOWNLOAD_BASE = `https://github.com/LionSR/TeXRA/releases/download/${TAG}`;

export const DESKTOP_RELEASE = Object.freeze({
  version: VERSION,
  releasePageUrl: `https://github.com/LionSR/TeXRA/releases/tag/${TAG}`,
  macDmg: Object.freeze({
    label: 'Download for macOS',
    note: 'Apple Silicon & Intel · Signed & notarized',
    size: '242 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-mac-universal.dmg`,
  }),
  macZip: Object.freeze({
    label: 'macOS (.zip)',
    size: '235 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-mac-universal.zip`,
  }),
  linuxAppImage: Object.freeze({
    label: 'Linux (.AppImage)',
    size: '145 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-linux-x86_64.AppImage`,
  }),
  linuxDeb: Object.freeze({
    label: 'Linux (.deb)',
    size: '115 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-linux-amd64.deb`,
  }),
});
