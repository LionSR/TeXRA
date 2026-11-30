// Single source of truth for TeXRA Desktop installer download links shown across
// the website (landing hero, bottom CTA, Desktop guide, and Installation guide).
// Update this entry when a new desktop release is published.
const TAG = 'desktop-v1.0.0-preview.5';
const VERSION = '1.0.0-preview.5';
const DOWNLOAD_BASE = `https://github.com/LionSR/TeXRA/releases/download/${TAG}`;

export const DESKTOP_RELEASE = {
  version: VERSION,
  tag: TAG,
  releasePageUrl: `https://github.com/LionSR/TeXRA/releases/tag/${TAG}`,
  allReleasesUrl: 'https://github.com/LionSR/TeXRA/releases',
  macDmg: {
    label: 'Download for macOS',
    shortLabel: 'macOS (.dmg)',
    filename: `TeXRA-${VERSION}-mac-universal.dmg`,
    note: 'Apple Silicon & Intel · Signed & notarized',
    size: '231 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-mac-universal.dmg`,
  },
  macZip: {
    label: 'macOS (.zip)',
    filename: `TeXRA-${VERSION}-mac-universal.zip`,
    note: 'Universal app archive',
    size: '224 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-mac-universal.zip`,
  },
  linuxAppImage: {
    label: 'Linux (.AppImage)',
    filename: `TeXRA-${VERSION}-linux-x86_64.AppImage`,
    note: 'x86_64 portable',
    size: '138 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-linux-x86_64.AppImage`,
  },
  linuxDeb: {
    label: 'Linux (.deb)',
    filename: `TeXRA-${VERSION}-linux-amd64.deb`,
    note: 'Debian / Ubuntu amd64',
    size: '110 MB',
    href: `${DOWNLOAD_BASE}/TeXRA-${VERSION}-linux-amd64.deb`,
  },
};
