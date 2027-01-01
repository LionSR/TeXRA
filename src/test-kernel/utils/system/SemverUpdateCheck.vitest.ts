import { expect } from 'vitest';
import { it } from '@effect/vitest';
import { NodeFileSystem } from '@effect/platform-node';
import {
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Stream,
  SubscriptionRef,
} from 'effect';
import { FetchHttpClient } from 'effect/http';

import { globalValuesOver } from '@test/support/fsTestUtils';
import { hostFailed } from '@texra/controllers/session/hostCallFailure';

import {
  makeDesktopUpdates,
  matchesDesktopRelease,
} from '@desktop/main/desktopUpdateChecker';

const release = (version: string, feed = true) => ({
  tag_name: 'desktop-v' + version,
  prerelease: version.includes('-'),
  draft: false,
  assets: [
    { name: `TeXRA-${version}-mac-universal.zip`, size: 1234 },
    ...(feed ? [{ name: 'latest-mac.yml', size: 310 }] : []),
  ],
});

const releases = FetchHttpClient.layer.pipe(
  Layer.provide(
    Layer.succeed(FetchHttpClient.Fetch)(() =>
      Promise.resolve(
        Response.json([
          { ...release('4.0.0'), tag_name: 'v4.0.0' },
          { ...release('3.0.0'), draft: true },
          { ...release('2.0.0'), prerelease: true },
          release('1.2.0-preview.10', false),
          release('1.2.0-preview.9'),
          release('1.1.0'),
        ]),
      ),
    ),
  ),
);

const records = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return globalValuesOver(
      yield* fs.makeTempDirectoryScoped({ prefix: 'texra-updates-' }),
    );
  }),
).pipe(Layer.provide(NodeFileSystem.layer));
const desktop = Layer.merge(releases, records);

it.effect(
  'only an explicit download prepares an update in notify mode, and off survives a relaunch',
  () =>
    Effect.gen(function* () {
      const open = makeDesktopUpdates({
        currentVersion: '1.0.0',
        installer: {
          suffix: 'mac-universal.zip',
          feed: 'latest-mac.yml',
          prepare: () => Effect.succeed(() => {}),
        },
      });
      const updates = yield* open;
      yield* updates.setMode('off');
      const reopened = yield* open;
      yield* reopened.background;
      expect((yield* SubscriptionRef.get(reopened.status)).update).toBeNull();
      yield* reopened.setMode('notify');
      yield* reopened.background;
      const offer = { state: 'available', version: '1.1.0' };
      expect((yield* SubscriptionRef.get(reopened.status)).update).toEqual(
        offer,
      );
      yield* reopened.download(offer.version);
      yield* SubscriptionRef.changes(reopened.status).pipe(
        Stream.filter(({ update }) => update?.state === 'ready'),
        Stream.runHead,
      );
      expect(reopened.restart()).toBeTypeOf('function');
    }).pipe(Effect.provide(desktop)),
);

it.effect(
  'a stable build waits for native preparation and keeps that update across checks',
  () =>
    Effect.gen(function* () {
      const prepared = yield* Deferred.make<void>();
      const updates = yield* makeDesktopUpdates({
        currentVersion: '1.0.0',
        installer: {
          suffix: 'mac-universal.zip',
          feed: 'latest-mac.yml',
          prepare: () => Deferred.await(prepared).pipe(Effect.as(() => {})),
        },
      });
      const downloading = { state: 'downloading', version: '1.1.0' };
      expect(yield* updates.check).toEqual(downloading);
      expect(yield* updates.check).toEqual(downloading);
      expect(updates.restart()).toBeUndefined();
      yield* Deferred.succeed(prepared, undefined);
      yield* SubscriptionRef.changes(updates.status).pipe(
        Stream.filter(({ update }) => update?.state === 'ready'),
        Stream.runHead,
      );
      expect(yield* updates.check).toEqual({
        state: 'ready',
        version: '1.1.0',
      });
      expect(updates.restart()).toBeTypeOf('function');
    }).pipe(Effect.provide(desktop)),
);

it.effect(
  'a preview without update metadata offers the newer installer for manual download',
  () =>
    Effect.gen(function* () {
      const updates = yield* makeDesktopUpdates({
        currentVersion: '1.2.0-preview.9',
        installer: {
          suffix: 'mac-universal.zip',
          feed: 'latest-mac.yml',
          prepare: () => Effect.die('A release without a feed cannot install'),
        },
      });
      expect(yield* updates.check).toEqual({
        state: 'manual',
        version: '1.2.0-preview.10',
      });
    }).pipe(Effect.provide(desktop)),
);

it.effect(
  'a failed download leaves a manual option and can be retried in the same process',
  () =>
    Effect.gen(function* () {
      let online = false;
      const updates = yield* makeDesktopUpdates({
        currentVersion: '1.0.0',
        installer: {
          suffix: 'mac-universal.zip',
          feed: 'latest-mac.yml',
          prepare: () =>
            online
              ? Effect.succeed(() => {})
              : Effect.fail(hostFailed('download update', 'offline')),
        },
      });
      const waitFor = (state: 'failed' | 'ready') =>
        SubscriptionRef.changes(updates.status).pipe(
          Stream.filter(({ update }) => update?.state === state),
          Stream.runHead,
        );
      yield* updates.check;
      yield* waitFor('failed');
      expect(updates.restart()).toBeUndefined();
      online = true;
      yield* updates.check;
      yield* waitFor('ready');
      expect(updates.restart()).toBeTypeOf('function');
    }).pipe(Effect.provide(desktop)),
);

it('rejects an update manifest that redirects or substitutes the selected release', () => {
  const selected = {
    version: '1.1.0',
    name: 'TeXRA-1.1.0-mac-universal.zip',
    size: 1234,
  };
  const file = {
    url: selected.name,
    size: selected.size,
    sha512: Buffer.alloc(64, 1).toString('base64'),
  };
  const feed = { version: selected.version, files: [file] };
  expect(matchesDesktopRelease(feed, selected)).toBe(true);
  expect(
    matchesDesktopRelease({ ...feed, version: '1.2.0-preview.1' }, selected),
  ).toBe(false);
  for (const other of [
    { ...file, url: 'https://example.org/' + file.url },
    { ...file, sha512: '' },
    { ...file, size: 1245 },
  ]) {
    expect(matchesDesktopRelease({ ...feed, files: [other] }, selected)).toBe(
      false,
    );
  }
});
