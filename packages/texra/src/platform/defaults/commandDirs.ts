/**
 * The directories every TeXRA host adds to the PATH its commands run and
 * resolve on (the harness's `CommandDirs`): the package managers, Git, Perl,
 * Ghostscript and TeX distributions a GUI-launched process may lack on PATH.
 */
import * as path from 'node:path';

import { globSync } from 'glob';
import { Result } from 'effect';

import {
  existsAtAbsolute,
  readHomeDirectory,
  writeLogLine,
} from '@texra-ai/worldline/node';
import { normalizeFilePath, toErrorMessage } from '@texra-ai/worldline/schemas';

/**
 * Name a directory {@link commandDirs} had to skip. The directories are
 * computed synchronously, for the harness's `CommandDirs`, with no fiber to
 * log from, so this writes the sink directly at computation time.
 */
function warnSkippedDir(message: string): void {
  writeLogLine('platformPaths', message);
}

/**
 * An absolute root read from the environment, or null. `existsAtAbsolute`
 * throws on a relative path, which here would keep the process from
 * starting, so a relative value is skipped and reported.
 */
function absoluteEnvRoot(value: string, variable: string): string | null {
  if (path.isAbsolute(value)) return value;
  warnSkippedDir(
    `Ignoring ${variable}=${value}: it must be an absolute path to be searched for tools.`,
  );
  return null;
}

const holdsPerl = (dir: string): boolean =>
  existsAtAbsolute(path.join(dir, 'perl.exe'));

/** Glob matches sorted in descending order. A failed glob drops a whole tool
 *  directory from PATH, so it is named rather than silently empty. */
function globDescending(pattern: string): string[] {
  try {
    return globSync(pattern).toSorted().toReversed();
  } catch (err) {
    warnSkippedDir(`Glob failed for ${pattern}: ${toErrorMessage(err)}`);
    return [];
  }
}

/**
 * Compute the common tool directories for the current platform, expanding
 * the version-stamped install roots (TeX Live, Ghostscript, Scoop apps) as
 * they are now. The process layer computes them once and serves them as the
 * harness's `CommandDirs`; every caller inside Effect reads that service.
 */
export function commandDirs(): readonly string[] {
  const dirs: string[] = [];
  const platform = process.platform;
  const home = Result.getOrUndefined(readHomeDirectory());
  // `~/bin`, and `~/.local/bin`, where Claude Code's installer writes.
  const homeBins =
    home === undefined
      ? []
      : [path.join(home, 'bin'), path.join(home, '.local', 'bin')];

  if (platform === 'darwin') {
    dirs.push(
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/Library/TeX/texbin',
      '/Applications/MiKTeX Console.app/Contents/bin',
      ...homeBins,
    );
  } else if (platform === 'win32') {
    dirs.push(
      'C:\\Program Files\\MiKTeX\\miktex\\bin\\x64',
      'C:\\Program Files\\MiKTeX\\miktex\\bin',
      'C:\\Program Files (x86)\\MiKTeX\\miktex\\bin',
      // Strawberry Perl (recommended Perl distribution for Windows)
      'C:\\Strawberry\\perl\\bin',
      // Git for Windows, whose installer can leave it off PATH. Only `cmd`,
      // the wrappers for callers outside bash: `bin` would also put Git's
      // MSYS `bash`/`sh` on every spawned command's PATH.
      'C:\\Program Files\\Git\\cmd',
      'C:\\Program Files (x86)\\Git\\cmd',
    );

    // Ghostscript installs under a version-stamped directory. Any installed
    // version works, so the order among them does not matter.
    for (const programFiles of ['C:/Program Files', 'C:/Program Files (x86)']) {
      dirs.push(...globDescending(`${programFiles}/gs/*/bin`));
    }
    const localAppDataFallback = process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, 'AppData', 'Local')
      : null;
    const localAppData = process.env.LOCALAPPDATA
      ? absoluteEnvRoot(process.env.LOCALAPPDATA, 'LOCALAPPDATA')
      : localAppDataFallback;
    if (localAppData) {
      dirs.push(
        // MiKTeX per-user install
        path.join(localAppData, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'),
        path.join(localAppData, 'Programs', 'MiKTeX', 'miktex', 'bin'),
        // MiKTeX installed directly under LOCALAPPDATA (without Programs)
        path.join(localAppData, 'MiKTeX', 'miktex', 'bin', 'x64'),
        path.join(localAppData, 'MiKTeX', 'miktex', 'bin'),
        // Git for Windows installed per-user (the default when the installer
        // runs without admin rights).
        path.join(localAppData, 'Programs', 'Git', 'cmd'),
        // The Codex CLI's Windows installer. It adds this directory to the
        // user PATH, which a process already running does not see.
        path.join(localAppData, 'Programs', 'OpenAI', 'Codex', 'bin'),
      );
    }

    const scoopEnv = process.env.SCOOP || process.env.SCOOP_HOME;
    const scoopFallback = process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, 'scoop')
      : null;
    const scoopDir = scoopEnv
      ? absoluteEnvRoot(scoopEnv, 'SCOOP')
      : scoopFallback;
    if (scoopDir && existsAtAbsolute(scoopDir)) {
      dirs.push(path.join(scoopDir, 'shims'));
      // Forward slashes: `glob` reads a backslash as an escape.
      dirs.push(
        ...globDescending(`${normalizeFilePath(scoopDir)}/apps/*/current`),
      );
    }

    const msysRoots = new Set(['C:\\msys64', 'C:\\msys32']);
    const msysHome = process.env.MSYS2_HOME
      ? absoluteEnvRoot(process.env.MSYS2_HOME, 'MSYS2_HOME')
      : null;
    if (msysHome) {
      msysRoots.add(msysHome);
    }

    for (const root of msysRoots) {
      dirs.push(
        ...['usr\\bin', 'mingw64\\bin', 'mingw32\\bin']
          .map((sub) => path.join(root, sub))
          .filter(holdsPerl),
      );
    }

    // TeX Live for Windows bundles its own Perl (tlperl) without putting it
    // on PATH. Last, so a user-installed Perl wins.
    const tlperlPatterns = ['C:/texlive/*/tlpkg/tlperl/bin'];
    if (process.env.USERPROFILE) {
      tlperlPatterns.push(
        `${normalizeFilePath(process.env.USERPROFILE)}/texlive/*/tlpkg/tlperl/bin`,
      );
    }
    for (const pattern of tlperlPatterns) {
      dirs.push(...globDescending(pattern).filter(holdsPerl));
    }
  } else {
    // Linux/Unix paths
    dirs.push(
      '/usr/local/bin',
      '/usr/bin',
      '/opt/miktex/bin', // MiKTeX installed via APT/AUR
      '/snap/bin', // Ubuntu snap packages
      '/home/linuxbrew/.linuxbrew/bin',
      ...homeBins,
    );
  }

  const texBinPatterns =
    platform === 'win32'
      ? ['C:/texlive/*/bin/*']
      : ['/usr/local/texlive/*/bin/*'];
  if (home !== undefined) {
    const normalized = normalizeFilePath(home);
    texBinPatterns.push(
      `${normalized}/texlive/*/bin/*`,
      `${normalized}/TinyTeX/bin/*`,
    );
  }

  // A TeX Live script (`latexdiff.pl`, ...) is not found here: the
  // resolver asks `kpsewhich`, which ships beside it in every distribution.
  for (const pattern of texBinPatterns) {
    dirs.push(...globDescending(pattern));
  }

  return [...new Set(dirs)];
}
