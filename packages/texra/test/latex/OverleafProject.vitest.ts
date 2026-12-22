import { describe, expect, it } from 'vitest';

import {
  overleafGitClone,
  parseLatexGitUrl,
} from '@texra/latex/overleafProject';

const ID = '0123456789abcdef01234567';

const OVERLEAF_REMOTE = {
  protocol: 'https' as const,
  host: 'git.overleaf.com',
  path: `/${ID}`,
  isOverleaf: true,
};

describe('overleafGitClone', () => {
  it('clones a tokenless remote and hands the token to git out of band', () => {
    const clone = overleafGitClone(OVERLEAF_REMOTE, 'olp_a/b+c');
    // The recorded remote and every argument are free of the token; only
    // the helper's environment and the approval input carry it.
    expect(clone.args.slice(-3)).toEqual([
      'clone',
      `https://git@git.overleaf.com/${ID}`,
      '.',
    ]);
    expect(clone.args.join(' ')).not.toContain('olp_');
    expect(clone.env).toEqual({ TEXRA_GIT_TOKEN: 'olp_a/b+c' });
    expect(clone.approval).toBe(
      'protocol=https\nhost=git.overleaf.com\nusername=git\npassword=olp_a/b+c\n\n',
    );
  });
});

it('keeps a credential typed into the URL out of the remote host', () => {
  expect(parseLatexGitUrl(`https://me:secret@Git.Overleaf.com/${ID}`)).toEqual(
    OVERLEAF_REMOTE,
  );
});

// Failure mode: a project URL on Overleaf's git host was read as a
// self-hosted ShareLaTeX one, cloned from `/git/<id>` under a ShareLaTeX
// token key.
it('reads a project URL on the git host as Overleaf', () => {
  expect(parseLatexGitUrl(`https://git.overleaf.com/project/${ID}`)).toEqual(
    OVERLEAF_REMOTE,
  );
});

// Failure mode: a self-hosted `http:` URL was cloned over `https:` without a
// word, so a server on this machine could not be cloned at all.
it('takes a self-hosted http URL only from this machine', () => {
  expect(parseLatexGitUrl(`http://tex.example.com/project/${ID}`)).toBe(
    'unencryptedProject',
  );
  expect(parseLatexGitUrl(`http://localhost:8080/project/${ID}`)).toEqual({
    protocol: 'http',
    host: 'localhost:8080',
    path: `/git/${ID}`,
    isOverleaf: false,
  });
});
