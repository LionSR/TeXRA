// Desktop installer links for the website. The hrefs start on the releases
// list, then follow the newest `desktop-v` release so a published build
// shows up without editing this file.
import { reactive } from 'vue';

export const DESKTOP_RELEASES_URL =
  'https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true';

const RELEASES_API =
  'https://api.github.com/repos/LionSR/TeXRA/releases?per_page=20';

/** Megabytes the way Finder and browser download UIs round them. */
const megabytes = (bytes) => `${Math.round(bytes / 1e6)} MB`;

const asset = (label, size, note = '') =>
  reactive({
    label,
    note,
    size,
    href: DESKTOP_RELEASES_URL,
  });

export const DESKTOP_RELEASE = reactive({
  version: 'latest',
  releasePageUrl: DESKTOP_RELEASES_URL,
  macDmg: asset(
    'Download for macOS',
    '242 MB',
    'Apple Silicon & Intel · Signed & notarized',
  ),
  macZip: asset('macOS (.zip)', '235 MB'),
  linuxAppImage: asset('Linux (.AppImage)', '144 MB'),
  linuxDeb: asset('Linux (.deb)', '115 MB'),
});

const fileFor = (release, suffix) =>
  release.assets?.find((item) => item.name?.endsWith(suffix));

const applyFile = (target, release, suffix, page) => {
  const file = fileFor(release, suffix);
  target.href = file?.browser_download_url ?? page;
  target.size = file ? megabytes(file.size) : '';
};

let loading;
/** Resolve the newest desktop release. A failed lookup keeps the releases list. */
export function loadLatestDesktopRelease() {
  if (loading != null) return loading;
  if (typeof fetch !== 'function') return Promise.resolve();
  loading = fetch(RELEASES_API, {
    headers: { accept: 'application/vnd.github+json' },
  })
    .then((response) => (response.ok ? response.json() : Promise.reject()))
    .then((releases) => {
      const release = releases.find((item) =>
        String(item.tag_name ?? '').startsWith('desktop-v'),
      );
      if (release == null) return;
      const page = release.html_url || DESKTOP_RELEASES_URL;
      DESKTOP_RELEASE.version = String(release.tag_name).replace(
        /^desktop-v/,
        '',
      );
      DESKTOP_RELEASE.releasePageUrl = page;
      applyFile(DESKTOP_RELEASE.macDmg, release, '-mac-universal.dmg', page);
      applyFile(DESKTOP_RELEASE.macZip, release, '-mac-universal.zip', page);
      applyFile(
        DESKTOP_RELEASE.linuxAppImage,
        release,
        '-linux-x86_64.AppImage',
        page,
      );
      applyFile(DESKTOP_RELEASE.linuxDeb, release, '-linux-amd64.deb', page);
    })
    .catch(() => {
      loading = undefined;
    });
  return loading;
}

if (typeof window !== 'undefined') loadLatestDesktopRelease();
