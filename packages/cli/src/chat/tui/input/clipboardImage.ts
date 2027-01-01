// The chat's ctrl+v image paste. Terminals do not forward binary clipboard data
// through bracketed paste, so it asks the OS clipboard with built-in tools:
// osascript on macOS, wl-paste or xclip on Linux, PowerShell on Windows. The
// picture goes to the same `pasted/` directory as the extension's.

import { platform as osPlatform } from 'node:os';
import { join } from 'node:path';

import { Effect, FileSystem, Result, Schema, Stream } from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as CommandLine from 'effect/process/CommandLine';

import { meansAbsent, executeOutsideProject } from '@texra-ai/worldline/node';
import { hostFailed } from '@texra/controllers/session/hostCallFailure';
import { generatePastedImageName } from '@texra/shared/utils/pastedImageName';
import { savePastedImageBuffer } from '@texra/utils/files/pastedImageUtils';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { formatBytes } from '@texra-ai/worldline/schemas';
import type { PlatformError } from 'effect/PlatformError';

const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

/** A clipboard tool's stdout passed {@link MAX_IMAGE_BYTES}. */
class ClipboardImageTooLarge extends Schema.TaggedError<ClipboardImageTooLarge>()(
  'ClipboardImageTooLarge',
  {},
) {}

/** The clipboard probe failed at a foreign edge, in the cause's own words,
 *  which is what the input bar's error hook prints. */
const probeFailed = (cause: unknown) => hostFailed('clipboardImage', cause);

/** The clipboard's PNG, or why there is none to attach. */
type ClipboardRead = Buffer | { readonly reason: string };

const NO_IMAGE: ClipboardRead = { reason: 'No image found on the clipboard.' };
const TOO_LARGE: ClipboardRead = {
  reason: `Clipboard image is over the ${formatBytes(MAX_IMAGE_BYTES)} attachment limit.`,
};

/** The PNG `command` wrote to `outFile`; no image when it failed or left the
 *  'NO_IMAGE' mark. */
const readWrittenPng = Effect.fn('readWrittenPng')(function* (
  command: readonly [string, ...string[]],
  outFile: string,
) {
  const result = yield* executeOutsideProject([...command], { quiet: true });
  if (!result.success || result.stdout.includes('NO_IMAGE')) return NO_IMAGE;
  const fs = yield* FileSystem.FileSystem;
  const { size } = yield* fs.stat(outFile);
  if (Number(size) > MAX_IMAGE_BYTES) return TOO_LARGE;
  const bytes = yield* fs.readFile(outFile);
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}, Effect.mapError(probeFailed));

const readClipboardPngMac = (outFile: string) =>
  // The first statement fails when the clipboard holds no image.
  readWrittenPng(
    [
      'osascript',
      '-e',
      'set png_data to (the clipboard as «class PNGf»)',
      '-e',
      `set fp to open for access POSIX file "${outFile}" with write permission`,
      '-e',
      'write png_data to fp',
      '-e',
      'close access fp',
    ],
    outFile,
  );

/** One Linux clipboard tool's PNG bytes, stopped past the size limit. The
 *  scope's release kills a tool stopped early. */
const readToolBytes = Effect.fn('readToolBytes')(function* (
  cmd: string,
  args: readonly string[],
) {
  const handle = yield* ChildProcess.make(cmd, args, {
    stdin: 'ignore',
    stderr: 'ignore',
    detached: false,
    forceKillAfter: '5 seconds',
  });
  const chunks = yield* handle.stdout.pipe(
    Stream.runFoldEffect(
      (): { chunks: Uint8Array[]; size: number } => ({ chunks: [], size: 0 }),
      (acc, chunk) => {
        const size = acc.size + chunk.length;
        if (size > MAX_IMAGE_BYTES) {
          return Effect.fail(new ClipboardImageTooLarge());
        }
        acc.chunks.push(chunk);
        return Effect.succeed({ chunks: acc.chunks, size });
      },
    ),
  );
  const code = yield* handle.exitCode;
  return code === 0 ? Buffer.concat(chunks.chunks) : Buffer.alloc(0);
}, Effect.scoped);

// Wayland's tool, then X11's. Both are optional. A tool that ran and found no
// image exits non-zero, which reads as empty bytes.
const readClipboardPngLinux = Effect.gen(function* () {
  const attempts: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['wl-paste', ['--type', 'image/png']],
    ['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-o']],
  ];
  let read: ClipboardRead = {
    reason: 'Image paste on Linux needs wl-clipboard (Wayland) or xclip (X11).',
  };
  for (const [cmd, args] of attempts) {
    const outcome = yield* Effect.result(readToolBytes(cmd, args));
    if (Result.isSuccess(outcome)) {
      if (outcome.success.length > 0) return outcome.success;
      read = NO_IMAGE;
      continue;
    }
    const failure: ClipboardImageTooLarge | PlatformError = outcome.failure;
    if (failure._tag === 'ClipboardImageTooLarge') return TOO_LARGE;
    if (!meansAbsent(failure)) return yield* probeFailed(failure);
  }
  return read;
});

function readClipboardPngWindows(outFile: string) {
  // A temp path holds no NUL, the one thing quoting fails on.
  const quotedOutFile = Result.getOrThrow(
    CommandLine.quote(outFile, { format: 'powershell' }),
  );
  const script = `$img = Get-Clipboard -Format Image; if ($img) { Add-Type -AssemblyName System.Drawing; $img.Save(${quotedOutFile}, [System.Drawing.Imaging.ImageFormat]::Png) } else { Write-Output 'NO_IMAGE' }`;
  return readWrittenPng(
    ['powershell', '-NoProfile', '-Command', script],
    outFile,
  );
}

/** Save the clipboard's image under `roots`' `pasted/` directory: its path
 *  there, or why there is none to attach. */
export const attachClipboardImage = Effect.fn('attachClipboardImage')(
  function* (roots: Pick<WorkspaceRoots, 'workspace' | 'storage'>) {
    const plat = osPlatform();
    if (plat !== 'darwin' && plat !== 'linux' && plat !== 'win32')
      return { reason: `Image paste is not supported on ${plat}.` };

    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs
      .makeTempDirectoryScoped({ prefix: 'texra-clip-' })
      .pipe(Effect.mapError(probeFailed));
    const outFile = join(dir, 'clipboard.png');
    const read: ClipboardRead = yield* plat === 'linux'
      ? readClipboardPngLinux
      : plat === 'darwin'
        ? readClipboardPngMac(outFile)
        : readClipboardPngWindows(outFile);
    if (!Buffer.isBuffer(read)) return read;
    const path = yield* savePastedImageBuffer(
      roots,
      read,
      generatePastedImageName('png'),
    );
    return { path };
  },
  Effect.scoped,
);
