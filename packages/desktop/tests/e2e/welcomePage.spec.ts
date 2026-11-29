// The first-run page on a fresh profile: it reads the folders Claude Code's
// and Codex's session history names once asked, and opens the checked ones
// as projects.
//
// What the history can hold that must not become a project row:
// - a Claude Code session whose first record is a summary with no folder;
// - a Codex subagent's session, whose folder is its parent session's;
// - a folder since deleted;
// - a session that ran in an agent's own home (a worktree it made).
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { expect, test } from './electronApp.js';

const jsonl = (...records: readonly object[]) =>
  `${records.map((record) => JSON.stringify(record)).join('\n')}\n`;

test('the welcome page opens folders found in agent history', async ({
  profile,
  launch,
}) => {
  const claudeHome = join(profile.home, '.claude');
  const codexHome = join(profile.home, '.codex');
  const paper = join(profile.home, 'papers', 'tensor-bounds');
  const notes = join(profile.home, 'papers', 'gauge-notes');
  const deleted = join(profile.home, 'papers', 'deleted');
  mkdirSync(paper, { recursive: true });
  mkdirSync(notes, { recursive: true });

  // The list is ordered by when a folder's last session was written, so
  // each session file's time is set: the paper's are the newer.
  const written = (file: string, contents: string, minutesAgo: number) => {
    writeFileSync(file, contents);
    const at = new Date(Date.now() - minutesAgo * 60_000);
    utimesSync(file, at, at);
  };
  const claudeSessions = (folder: string, ids: readonly string[]) => {
    const directory = join(
      claudeHome,
      'projects',
      folder.replaceAll(/[^a-zA-Z0-9]/g, '-'),
    );
    mkdirSync(directory, { recursive: true });
    for (const id of ids)
      written(
        join(directory, `${id}.jsonl`),
        jsonl(
          { type: 'summary', summary: 'Earlier work' },
          { type: 'user', sessionId: id, cwd: folder },
        ),
        5,
      );
  };
  claudeSessions(paper, ['s1', 's2', 's3']);
  claudeSessions(deleted, ['s4', 's5', 's6']);

  const day = join(codexHome, 'sessions', '2026', '11', '27');
  mkdirSync(day, { recursive: true });
  const codexSession = (name: string, payload: object, minutesAgo = 60) =>
    written(
      join(day, `rollout-2026-11-27T10-00-00-${name}.jsonl`),
      jsonl({ type: 'session_meta', payload }),
      minutesAgo,
    );
  codexSession('paper', { id: 'c1', cwd: paper, source: 'cli' }, 5);
  codexSession('notes', { id: 'c2', cwd: notes, source: 'cli' });
  codexSession('subagent', {
    id: 'c3',
    cwd: join(profile.home, 'papers'),
    source: { subagent: 'review' },
  });
  codexSession('worktree', {
    id: 'c4',
    cwd: join(codexHome, 'worktrees', 'w1'),
    source: 'cli',
  });

  const { page } = await launch({
    CLAUDE_CONFIG_DIR: claudeHome,
    CODEX_HOME: codexHome,
  });
  const welcome = page.locator('welcome-page');
  await expect(welcome.getByRole('heading', { level: 1 })).toHaveText(
    'Welcome to TeXRA',
  );
  // Nothing is read until asked for.
  await expect(welcome.locator('.project')).toHaveCount(0);
  await welcome.locator('#welcomeFindProjectsButton').click();

  // The folder used in four sessions is checked to begin with; the one used
  // once is listed, unchecked.
  await expect(welcome.locator('#welcomeProjectsCheckbox')).toContainText(
    'Open 1 project',
  );
  await welcome.locator('#welcomeReviewProjectsButton').click();
  const rows = welcome.locator('.project');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(basename(paper));
  await expect(rows.nth(0)).toContainText('Claude Code, Codex');
  await expect(rows.nth(0)).toContainText('4 sessions');
  await expect(rows.nth(1)).toContainText(basename(notes));
  await page.screenshot({
    path: test.info().outputPath('welcome-found-projects.png'),
    animations: 'disabled',
  });

  await welcome.locator('#welcomeOpenProjectsButton').click();
  const rail = page.getByRole('region', { name: 'Open projects' });
  await expect(
    rail.getByRole('button', { name: basename(paper), exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('welcome-project-opened.png'),
    animations: 'disabled',
  });
});
