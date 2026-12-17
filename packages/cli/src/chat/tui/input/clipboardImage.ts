// Clipboard image adapter for the chat TUI.
//
// Terminals do not forward binary clipboard data through bracketed paste, so
// image attachment is an explicit action (ctrl+v) that probes the OS clipboard
// out-of-band, mirroring Claude Code's approach with built-in tooling only (no
// extra installs on macOS/Windows):
//   - macOS:   osascript `«class PNGf»` → temp PNG
//   - Linux:   wl-paste (Wayland) / xclip (X11) image/png
//   - Windows: PowerShell Get-Clipboard -Format Image → PNG
// The saved file flows through the same shared `pasted/` storage dir +
// `run/mediaInput` path as the extension webview, so no model-layer code is
// duplicated.
//
// The probe is a program, not a promise: the input bar that offers ctrl+v
// runs it on the process runtime it already holds, so nothing here runs an
// Effect of its own and the clipboard tools stay one wrapped foreign edge.

import { platform as osPlatform } from 'node:os';
import { dirname, join } from 'node:path';

import { Effect, FileSystem, type Path, Result, Schema, Stream } from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';
import * as CommandLine from 'effect/process/CommandLine';

import { sessionFsLayer } from '@texra-ai/worldline/host';
import { meansAbsent, executeCommand } from '@texra-ai/worldline/node';
import { hostFailed } from '@texra/controllers/session/hostCallFailure';
import type { HostFailed } from '@texra/hosts/uiHosts';
import { generatePastedImageName } from '@texra/shared/utils/pastedImageName';
import {
  type PastedImageSaveFailed,
  savePastedImageBuffer,
} from '@texra/utils/files/pastedImageUtils';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { formatBytes } from '@texra-ai/worldline/schemas';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import type { PlatformError } from 'effect/PlatformError';

const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

/** A clipboard tool's stdout passed {@link MAX_IMAGE_BYTES}. */
class ClipboardImageTooLarge extends Schema.TaggedError<ClipboardImageTooLarge>()(
  'ClipboardImageTooLarge',
  {},
) {}

/** The clipboard probe failed at a foreign edge (an OS clipboard tool, a
 *  temp-dir creation, or a temp-file read), in the cause's own words, which
 *  is what the input bar's error hook prints. */
const probeFailed = (cause: unknown): HostFailed =>
  hostFailed('clipboardImage', cause);

type ClipboardAttachResult =
  | {
      readonly ok: true;
      /** Absolute path to the saved image under the shared `pasted/` dir. */
      readonly path: string;
    }
  | { readonly ok: false; readonly reason: string };

/** Per-platform read result: PNG bytes, no image present, or unsupported. */
type ClipboardRead = Buffer | 'none' | 'unsupported' | 'too-large';

/** The PNG a platform reader wrote, or the size rejection. A failure here is
 *  the probe's failure, not "no image": it reaches the caller's error hook,
 *  worded by the errno text. */
const readPngFileWithinLimit: (
  outFile: string,
) => Effect.Effect<ClipboardRead, HostFailed, FileSystem.FileSystem> =
  Effect.fn('readPngFileWithinLimit')(function* (outFile: string) {
    const fs = yield* FileSystem.FileSystem;
    const { size } = yield* fs.stat(outFile);
    if (Number(size) > MAX_IMAGE_BYTES) return 'too-large' as const;
    const bytes = yield* fs.readFile(outFile);
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }, Effect.mapError(probeFailed));

/** The PNG a platform reader wrote to `outFile`, or 'none' when it failed
 *  or left the 'NO_IMAGE' mark. */
function readWrittenPng(
  command: readonly [string, ...string[]],
  outFile: string,
): Effect.Effect<
  ClipboardRead,
  HostFailed,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  return executeCommand([...command], {
    cwd: dirname(outFile),
    quiet: true,
  }).pipe(
    Effect.flatMap((result) =>
      result.success && !result.stdout.includes('NO_IMAGE')
        ? readPngFileWithinLimit(outFile)
        : Effect.succeed('none'),
    ),
  );
}

function readClipboardPngMac(
  outFile: string,
): Effect.Effect<
  ClipboardRead,
  HostFailed,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  // osascript ships with macOS — no external dependency. The first statement
  // fails when the clipboard holds no image, which is the 'none' outcome.
  return readWrittenPng(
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
}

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

function readClipboardPngLinux(): Effect.Effect<
  ClipboardRead,
  HostFailed,
  ChildProcessSpawner
> {
  // Prefer Wayland (wl-paste) then X11 (xclip). Both are optional; if neither
  // is installed we report unsupported rather than "no image". A tool that
  // ran and found no image exits non-zero, which reads as empty bytes; a tool
  // that is installed but could not run or be read is the probe's failure.
  const attempts: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['wl-paste', ['--type', 'image/png']],
    ['xclip', ['-selection', 'clipboard', '-t', 'image/png', '-o']],
  ];
  return Effect.gen(function* () {
    let toolFound = false;
    for (const [cmd, args] of attempts) {
      const outcome = yield* Effect.result(readToolBytes(cmd, args));
      if (outcome._tag === 'Success') {
        toolFound = true;
        if (outcome.success.length > 0) return outcome.success;
        continue;
      }
      const failure: ClipboardImageTooLarge | PlatformError = outcome.failure;
      if (failure._tag === 'ClipboardImageTooLarge') return 'too-large';
      if (meansAbsent(failure)) continue; // tool not installed → try next
      return yield* probeFailed(failure);
    }
    return toolFound ? 'none' : 'unsupported';
  });
}

function readClipboardPngWindows(
  outFile: string,
): Effect.Effect<
  ClipboardRead,
  HostFailed,
  FileSystem.FileSystem | ChildProcessSpawner
> {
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

/**
 * Read an image from the OS clipboard, persist it under `roots`' own `pasted/`
 * directory, and return its location. Yields `{ ok: false, reason }` when the
 * clipboard holds no image or the platform/tooling is unsupported — callers
 * surface `reason` and leave the text draft untouched. The directory the
 * platform readers write into is a scoped resource, removed on every exit:
 * success, failure and interruption alike.
 */
export function attachClipboardImage(
  roots: Pick<WorkspaceRoots, 'workspace' | 'storage'>,
): Effect.Effect<
  ClipboardAttachResult,
  HostFailed | PastedImageSaveFailed,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner
> {
  /** Nothing attached: the caller surfaces `reason` and keeps the draft. */
  const notAttached = (reason: string): ClipboardAttachResult => ({
    ok: false,
    reason,
  });
  return Effect.gen(function* () {
    const plat = osPlatform();
    if (plat !== 'darwin' && plat !== 'linux' && plat !== 'win32') {
      return notAttached(`Image paste is not supported on ${plat}.`);
    }

    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs
      .makeTempDirectoryScoped({ prefix: 'texra-clip-' })
      .pipe(Effect.mapError(probeFailed));
    const tmpFile = join(dir, 'clipboard.png');

    let reader: Effect.Effect<
      ClipboardRead,
      HostFailed,
      FileSystem.FileSystem | ChildProcessSpawner
    >;
    switch (plat) {
      case 'darwin':
        reader = readClipboardPngMac(tmpFile);
        break;
      case 'linux':
        reader = readClipboardPngLinux();
        break;
      default:
        reader = readClipboardPngWindows(tmpFile);
        break;
    }
    const read = yield* reader;

    if (read === 'unsupported') {
      return notAttached(
        'Image paste on Linux needs wl-clipboard (Wayland) or xclip (X11).',
      );
    }
    if (read === 'none') return notAttached('No image found on the clipboard.');
    if (read === 'too-large') {
      return notAttached(
        `Clipboard image is over the ${formatBytes(MAX_IMAGE_BYTES)} attachment limit.`,
      );
    }

    const path = yield* Effect.provide(
      savePastedImageBuffer(read, generatePastedImageName('png')),
      sessionFsLayer(roots),
    );
    return { ok: true as const, path };
  }).pipe(Effect.scoped);
}
