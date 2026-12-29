/**
 * Host-neutral Overleaf / ShareLaTeX git-remote domain logic.
 *
 * Pure parsing, token-spec derivation, and credential/URL construction
 * extracted from the VS Code clone command so the rules are unit-testable and
 * reusable by any host (CLI, desktop). No I/O, no `vscode`.
 */

const PROJECT_ID_PATTERN = /^[a-f0-9]{24}$/i;

/** A resolved Overleaf/ShareLaTeX git remote. */
export interface OverleafRemote {
  /** `http` only for a server on this machine. */
  protocol: 'https' | 'http';
  /** Git host the project clones from (e.g. `git.overleaf.com`). */
  host: string;
  /** Path component appended to the host (e.g. `/<id>` or `/git/<id>`). */
  path: string;
  /** True for overleaf.com itself; false for a self-hosted ShareLaTeX. */
  isOverleaf: boolean;
}

/** Overleaf's git host. */
const OVERLEAF_GIT_HOST = 'git.overleaf.com';

/** Overleaf's own remote for a project, whichever way its id was given. */
const overleafRemote = (id: string): OverleafRemote => ({
  protocol: 'https',
  host: OVERLEAF_GIT_HOST,
  path: `/${id}`,
  isOverleaf: true,
});

/** The hosts whose traffic stays on this machine. */
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '[::1]'];

/** Why a project cannot be cloned: the `CLONE_COPY` line that says so. */
type ProjectRejection = 'invalidProject' | 'unencryptedProject';

/**
 * Parse an Overleaf or ShareLaTeX URL into a clone target, or say why it is
 * none. A self-hosted `http:` URL is rejected unless its server is on this
 * machine: the clone sends a token, which would cross the network in the
 * clear. Overleaf itself is always cloned over `https:`. Accepts:
 *   - https://git.overleaf.com/<24-char-hex>
 *   - https://sharelatex.example.com/git/<24-char-hex>
 *   - https://git@sharelatex.example.com/git/<24-char-hex>
 *   - https://www.overleaf.com/project/<24-char-hex>
 *   - https://sharelatex.example.com/project/<24-char-hex>
 *   - bare 24-char hex (assumes Overleaf)
 */
export function parseLatexGitUrl(
  input: string,
): OverleafRemote | ProjectRejection {
  const trimmed = input.trim();

  // Bare project ID -> Overleaf
  if (PROJECT_ID_PATTERN.test(trimmed)) return overleafRemote(trimmed);

  // `URL` separates the host from any `user:password@` before it, so a
  // credential typed into the URL never reaches the recorded remote.
  const url = URL.parse(trimmed);
  if (url === null || !['https:', 'http:'].includes(url.protocol))
    return 'invalidProject';
  const segments = url.pathname.split('/').filter((part) => part !== '');
  const id = segments.pop();
  if (id === undefined || !PROJECT_ID_PATTERN.test(id)) return 'invalidProject';
  const kind = segments.join('/').toLowerCase();
  if (!['', 'git', 'project'].includes(kind)) return 'invalidProject';

  // A project page on any of Overleaf's hosts, or a URL on its git host, is
  // Overleaf's, cloned from `/<id>`.
  const host = url.host.replace(/^www\./, '');
  if (
    host === OVERLEAF_GIT_HOST ||
    (host === 'overleaf.com' && kind === 'project')
  )
    return overleafRemote(id);

  const local = LOCAL_HOSTS.includes(url.hostname);
  if (url.protocol === 'http:' && !local) return 'unencryptedProject';
  return {
    protocol: url.protocol === 'http:' ? 'http' : 'https',
    host: kind === 'project' ? host : url.host,
    path: kind === '' ? `/${id}` : `/git/${id}`,
    isOverleaf: false,
  };
}

/** Where a remote's git token is stored and what one must look like. How a
 *  host asks for it is worded in `@ui/copy/clone`. */
interface OverleafTokenSpec {
  /** Secret-storage key the token is cached under. */
  tokenKey: string;
  /** Optional format check; rejects obviously-wrong tokens before cloning. */
  tokenValidator?: (token: string) => boolean;
}

/** The token storage key and format rule for a remote. */
export function overleafTokenSpec(remote: OverleafRemote): OverleafTokenSpec {
  if (remote.isOverleaf) {
    return {
      tokenKey: 'overleaf.gitToken',
      tokenValidator: (t) => t.startsWith('olp_'),
    };
  }
  return { tokenKey: `sharelatex.${remote.host}.token` };
}

/**
 * Environment variable the per-invocation credential helper reads the token
 * from. Set only on the `git` process that needs it.
 */
const GIT_TOKEN_ENV = 'TEXRA_GIT_TOKEN';

/**
 * A credential helper that answers git's `get` with the token in
 * {@link GIT_TOKEN_ENV}. `printf`, not `echo`: some shells' `echo` rewrites
 * backslashes, and a ShareLaTeX password may hold one.
 */
const TOKEN_HELPER = `!f() { test "$1" = get && printf 'password=%s\\n' "$${GIT_TOKEN_ENV}"; }; f`;

/** A `git clone` of an Overleaf/ShareLaTeX project that authenticates with a token. */
export interface OverleafGitClone {
  /**
   * `git` arguments. The remote URL carries no credential, so the clone's
   * `.git/config` holds none; the configured credential helpers are cleared
   * for this one invocation and replaced by {@link TOKEN_HELPER}.
   */
  readonly args: readonly string[];
  /** Environment additions for that `git` process: the token for the helper. */
  readonly env: Readonly<Record<string, string>>;
  /**
   * Input for `git credential approve` once the clone succeeds, which hands
   * the token to the user's own credential helper (a keychain, the Git
   * credential manager) so a later pull or push authenticates. With no
   * helper configured git asks for the token instead.
   */
  readonly approval: string;
}

/** The clone of `remote` into the current directory, authenticated with `token`. */
export function overleafGitClone(
  remote: OverleafRemote,
  token: string,
): OverleafGitClone {
  return {
    args: [
      '-c',
      'credential.helper=',
      '-c',
      `credential.helper=${TOKEN_HELPER}`,
      'clone',
      `${remote.protocol}://git@${remote.host}${remote.path}`,
      '.',
    ],
    env: { [GIT_TOKEN_ENV]: token },
    approval: `protocol=${remote.protocol}\nhost=${remote.host}\nusername=git\npassword=${token}\n\n`,
  };
}
