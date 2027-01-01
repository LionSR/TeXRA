// One check and at most one prepared update for the desktop process. A
// window may close, reopen or reload without interrupting a download.
import {
  Cause,
  Effect,
  Option,
  Result,
  Schema,
  Semaphore,
  SubscriptionRef,
} from 'effect';

import { scopedFork } from '@texra-ai/worldline/host';
import {
  GlobalValues,
  withLogChannel,
  type ValueFamily,
} from '@texra-ai/worldline/plugins';
import type { HostFailed } from '@texra/hosts/uiHosts';
import {
  fetchUpdateSource,
  newestVersionFor,
  updateChecksDisabled,
} from '@texra/utils/system/updateCheck';
import {
  DesktopUpdateModeSchema,
  type DesktopUpdate,
  type DesktopUpdateMode,
  type DesktopUpdateStatus,
} from '../shared/desktopShellMessages.js';

const REPOSITORY = 'https://github.com/LionSR/TeXRA';
const TAG = 'desktop-v';
export const desktopReleasePage = (version: string) =>
  `${REPOSITORY}/releases/tag/${TAG}${version}`;
const VERSION =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-preview\.[1-9]\d*)?$/;

// /latest excludes previews, and releases of the other packages share the list.
const releases = fetchUpdateSource({
  url: 'https://api.github.com/repos/LionSR/TeXRA/releases?per_page=100',
  schema: Schema.Array(
    Schema.Struct({
      tag_name: Schema.String,
      draft: Schema.Boolean,
      prerelease: Schema.Boolean,
      assets: Schema.Array(
        Schema.Struct({ name: Schema.String, size: Schema.Int }),
      ),
    }),
  ),
  timeoutMs: 15000,
  headers: {
    accept: 'application/vnd.github+json',
    'user-agent': 'TeXRA-Desktop',
  },
});

export interface DesktopRelease {
  readonly version: string;
  readonly name: string;
  readonly size: number;
}

/** A package manager or unsigned build only gets a download link. */
export interface DesktopInstaller {
  readonly suffix: string;
  readonly feed?: string;
  /** Returns the restart action only after the OS can install on quit. */
  prepare?(
    release: DesktopRelease,
    feedUrl: string,
    onProgress: (percent: number) => void,
  ): Effect.Effect<() => void, HostFailed | Cause.TimeoutError>;
}

// Each feed describes exactly one installer. Reject remote URLs, other
// files and web payloads before electron-updater starts the download.
const Manifest = Schema.Struct({
  version: Schema.String,
  files: Schema.Array(
    Schema.Struct({
      url: Schema.String,
      sha512: Schema.String,
      size: Schema.Int,
    }),
  ),
  packages: Schema.optional(Schema.Never),
});

export function matchesDesktopRelease(
  value: unknown,
  selected: DesktopRelease,
): boolean {
  if (!Schema.is(Manifest)(value) || value.version !== selected.version)
    return false;
  const [file] = value.files;
  return (
    value.files.length === 1 &&
    file?.url === selected.name &&
    file.size === selected.size &&
    /^[A-Za-z0-9+/]{86}==$/.test(file.sha512)
  );
}

const UPDATE_MODE: ValueFamily<DesktopUpdateMode> = {
  name: 'desktop-update-mode',
  schema: DesktopUpdateModeSchema,
};

const findRelease = (installer: DesktopInstaller, currentVersion: string) =>
  Effect.gen(function* () {
    const published = yield* releases;
    if (!published) return 'offline' as const;
    const offers = new Map<
      string,
      { release: DesktopRelease; feed: boolean }
    >();
    for (const item of published) {
      if (item.draft || !item.tag_name.startsWith(TAG)) continue;
      const version = item.tag_name.slice(TAG.length);
      if (!VERSION.test(version) || item.prerelease !== version.includes('-'))
        continue;
      const name = `TeXRA-${version}-${installer.suffix}`;
      const asset = item.assets.find((file) => file.name === name);
      if (!asset || asset.size <= 0) continue;
      offers.set(version, {
        release: { version, name, size: asset.size },
        feed: item.assets.some(
          (file) => file.name === installer.feed && file.size > 0,
        ),
      });
    }
    const version = newestVersionFor([...offers.keys()], currentVersion);
    return version ? offers.get(version) : undefined;
  });

export const makeDesktopUpdates = Effect.fn('desktop.makeUpdates')(function* ({
  currentVersion,
  installer,
}: {
  currentVersion: string;
  installer: DesktopInstaller | undefined;
}) {
  const spawn = yield* scopedFork();
  const values = yield* GlobalValues;
  const saved = yield* values.get(UPDATE_MODE, 'profile').pipe(
    // A failed preference read must not enable a download or block startup.
    Effect.catch((error) =>
      Effect.logWarning('Could not read the update preference', error).pipe(
        withLogChannel('desktop'),
        Effect.as('off' as const),
      ),
    ),
  );
  const canInstall = !!installer?.prepare;
  const mode = saved ?? 'auto';
  const unavailable = !installer
    ? 'Update checks are available in installed builds of TeXRA.'
    : (yield* updateChecksDisabled())
      ? 'Update checks are disabled by TEXRA_NO_UPDATE_CHECK.'
      : undefined;
  const status = yield* SubscriptionRef.make<DesktopUpdateStatus>({
    currentVersion,
    mode: !canInstall && mode === 'auto' ? 'notify' : mode,
    canInstall,
    unavailable,
    update: null,
  });
  const setMode = (mode: DesktopUpdateMode) =>
    unavailable || (mode === 'auto' && !canInstall)
      ? Effect.void
      : SubscriptionRef.updateEffect(status, (previous) =>
          values
            .modify(UPDATE_MODE, ['profile'], () =>
              Result.succeed([undefined, { profile: mode }] as const),
            )
            .pipe(
              Effect.as({
                ...previous,
                mode,
                // A change applies to future downloads. Squirrel installs an
                // already staged update on exit regardless of this preference.
                update:
                  mode === 'off' &&
                  previous.update?.state !== 'ready' &&
                  previous.update?.state !== 'downloading'
                    ? null
                    : previous.update,
              }),
            ),
        );

  const checking = yield* Semaphore.make(1);
  let available: DesktopRelease | undefined;
  let restart: (() => void) | undefined;
  const show = (update: DesktopUpdate) =>
    SubscriptionRef.update(status, (current) => ({ ...current, update })).pipe(
      Effect.as(update),
    );

  // Start the transfer and publish its state together. Closing the window
  // that asked for it cannot leave the process stuck at "downloading".
  const prepare = (release: DesktopRelease) =>
    Effect.gen(function* () {
      const { version } = release;
      if (!installer?.prepare) return yield* show({ state: 'manual', version });
      const downloading = yield* show({ state: 'downloading', version });
      available = undefined;
      // The URL comes only from the validated version and our own repository.
      const url = `${REPOSITORY}/releases/download/${TAG}${version}/`;
      const progress = (percent: number) => {
        spawn(
          SubscriptionRef.update(status, (current) =>
            current.update?.state === 'downloading' &&
            current.update.version === version
              ? { ...current, update: { ...current.update, percent } }
              : current,
          ),
        );
      };
      spawn(
        installer.prepare(release, url, progress).pipe(
          Effect.flatMap((install) => {
            restart = install;
            return show({ state: 'ready', version });
          }),
          Effect.catchCauseIf(
            (cause) => !Cause.hasInterruptsOnly(cause),
            (cause) =>
              Effect.logWarning(
                'Could not prepare the desktop update',
                cause,
              ).pipe(
                withLogChannel('desktop'),
                Effect.andThen(show({ state: 'failed', version })),
              ),
          ),
        ),
      );
      return downloading;
    }).pipe(Effect.uninterruptible);

  const download = (version: string) =>
    checking.withPermit(
      Effect.suspend(() =>
        available?.version === version
          ? prepare(available).pipe(Effect.asVoid)
          : Effect.void,
      ),
    );

  const run = (automatic: boolean) =>
    Effect.gen(function* () {
      const { mode, update } = yield* SubscriptionRef.get(status);
      if (!installer || unavailable || (automatic && mode === 'off'))
        return null;
      if (update?.state === 'downloading' || update?.state === 'ready')
        return update;
      const offer = yield* findRelease(installer, currentVersion);
      if (offer === 'offline') return offer;
      // The user may have changed their preference during the request.
      const latest = (yield* SubscriptionRef.get(status)).mode;
      if (automatic && latest === 'off') return null;
      available = undefined;
      if (!offer) return yield* show(null);
      const { version } = offer.release;
      if (!offer.feed || !installer.prepare)
        return yield* show({ state: 'manual', version });
      if (latest === 'auto') return yield* prepare(offer.release);
      available = offer.release;
      return yield* show({ state: 'available', version });
    }).pipe(
      checking.withPermitsIfAvailable(1),
      Effect.map(Option.getOrElse(() => 'checking' as const)),
    );
  return {
    status,
    setMode,
    check: run(false),
    background: run(true),
    download,
    restart: () => restart,
  };
});

export type DesktopUpdates = Effect.Success<
  ReturnType<typeof makeDesktopUpdates>
>;
