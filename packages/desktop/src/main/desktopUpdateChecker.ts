import { Effect, Schema } from 'effect';

import {
  fetchUpdateSource,
  recordUpdateCheck,
  runDailyUpdateCheck,
} from '@texra/utils/system/updateCheck';

/**
 * Lightweight desktop update check.
 *
 * Polls the repository's recent GitHub releases for desktop ones (tagged
 * `desktop-vX.Y.Z`) and, when one this build is offered is newer than it,
 * hands the release off to a caller-supplied `notify` callback (a native
 * dialog with a download link — see `announceRelease` in
 * `desktopWindowHost.ts`). Deliberately NOT a full
 * updater: no download, no install, no feed files. Disable entirely with
 * `TEXRA_NO_UPDATE_CHECK=1`, mirroring the CLI's `updateChecker.ts`.
 */

/** The newest releases, previews among them: `/releases/latest` never
 *  answers with a pre-release, so a preview build would not see the next.
 *  The largest page, because the other packages' releases share the list. */
const RELEASES_API_URL =
  'https://api.github.com/repos/LionSR/TeXRA/releases?per_page=100';
/**
 * Known-constant releases page, always opened verbatim instead of the
 * unauthenticated API response's `html_url` — see `notify` wiring in
 * `desktopWindowHost.ts`. Never build a URL to open from network-provided data.
 */
export const DESKTOP_RELEASES_PAGE_URL =
  'https://github.com/LionSR/TeXRA/releases?q=desktop-v&expanded=true';
const DESKTOP_TAG_PREFIX = 'desktop-v';
/** Stable identifier for GitHub API request logging/diagnostics. */
const GITHUB_USER_AGENT = 'TeXRA-Desktop';
const FETCH_TIMEOUT_MS = 5000;

/** The versions of the recent desktop releases (`1.0.0`), or undefined on any
 *  failure. The extension, the CLI and the SDK release under other tags. */
const fetchDesktopReleases = () =>
  fetchUpdateSource({
    url: RELEASES_API_URL,
    schema: Schema.Array(Schema.Struct({ tag_name: Schema.String })),
    timeoutMs: FETCH_TIMEOUT_MS,
    headers: {
      accept: 'application/vnd.github+json',
      'user-agent': GITHUB_USER_AGENT,
    },
  }).pipe(
    Effect.map((releases) =>
      releases
        ?.map((release) => release.tag_name)
        .filter((tag) => tag.startsWith(DESKTOP_TAG_PREFIX))
        .map((tag) => tag.slice(DESKTOP_TAG_PREFIX.length)),
    ),
  );

interface CheckForDesktopUpdateOptions {
  currentVersion: string;
  /** Skip entirely for unpackaged/dev runs, whose version is not meaningful. */
  isPackaged: boolean;
  /** Announces the newer release's version. */
  notify: (version: string) => Effect.Effect<void, Error>;
}

/** One check. The window that runs it owns it: it stops when that window
 * closes, and the next window checks again. */
export const checkForDesktopUpdate = Effect.fn('checkForDesktopUpdate')(
  function* ({
    currentVersion,
    isPackaged,
    notify,
  }: CheckForDesktopUpdateOptions) {
    if (!isPackaged) return;
    const found = yield* runDailyUpdateCheck({
      currentVersion,
      host: 'desktop',
      fetchLatest: fetchDesktopReleases().pipe(
        Effect.map((versions) => ({
          versions,
          refreshed: versions !== undefined,
        })),
      ),
    });
    if (found === undefined) return;
    const { latest } = found;
    // The notice is a dialog, announced once per release: the release it
    // announced is recorded before an interruption can lose it.
    if (latest !== undefined && found.lastNotifiedVersion !== latest)
      yield* Effect.uninterruptible(
        notify(latest).pipe(
          Effect.andThen(
            recordUpdateCheck('desktop', { lastNotifiedVersion: latest }),
          ),
        ),
      );
    // A stamp that is not saved fails the check.
    yield* found.recordChecked;
  },
);
