import { expect } from 'vitest';
import { it } from '@effect/vitest';
import { NodeFileSystem } from '@effect/platform-node';
import { Effect, FileSystem, Layer, Stream, SubscriptionRef } from 'effect';
import { FetchHttpClient } from 'effect/http';

import { globalValuesOver } from '@test/support/fsTestUtils';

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
