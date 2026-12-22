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
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

import { expect, test, setSettingsTab } from './electronApp.js';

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

  const kimiHome = join(profile.home, '.kimi-code');
  const grokHome = join(profile.home, '.grok');
  const data = join(profile.home, '.local', 'share');
  const launched = await launch({
    CLAUDE_CONFIG_DIR: claudeHome,
    CODEX_HOME: codexHome,
    KIMI_CODE_HOME: kimiHome,
    GROK_HOME: grokHome,
    XDG_DATA_HOME: data,
    XDG_CONFIG_HOME: join(profile.home, '.config'),
  });
  const { page } = launched;
  const welcome = page.locator('welcome-page');
  await expect(welcome.getByRole('heading', { level: 1 })).toHaveText(
    'Welcome to TeXRA',
  );
  // The page alone does not read local history.
  await expect(welcome.locator('.project')).toHaveCount(0);
  await welcome.getByRole('button', { name: 'Find my projects' }).click();

  // The folder used in four sessions is checked to begin with.
  await expect(welcome.locator('#selectProjects')).toContainText(
    '1 of 2 selected',
  );
  const rows = welcome.locator('.project');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(basename(paper));
  await expect(rows.nth(0).locator('.sources wa-icon')).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('4 sessions');
  await expect(rows.nth(1)).toContainText(basename(notes));
  await page.screenshot({
    path: test.info().outputPath('welcome-found-projects.png'),
    animations: 'disabled',
  });

  await welcome.locator('#openProjects').click();
  const rail = page.getByRole('region', { name: 'Open projects' });
  await expect(
    rail.getByRole('button', { name: basename(paper), exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('welcome-project-opened.png'),
    animations: 'disabled',
  });

  // The settings page scans again after onboarding. One folder can be in
  // several histories, while the project already open stays off the list.
  const work = join(profile.home, 'papers', 'wave equations');
  const remote = join(profile.home, 'papers', 'on another machine');
  mkdirSync(work);
  mkdirSync(remote);
  for (const [root, file, metadata] of [
    [kimiHome, 'state.json', { workDir: work }],
    [grokHome, 'summary.json', { info: { cwd: work } }],
  ] as const) {
    const session = join(root, 'sessions', 'group', 'session');
    mkdirSync(session, { recursive: true });
    writeFileSync(join(session, file), JSON.stringify(metadata));
  }
  const gravity = join(profile.home, '.gemini', 'antigravity');
  mkdirSync(gravity, { recursive: true });
  const summary = new DatabaseSync(join(gravity, 'conversation_summaries.db'));
  summary.exec(
    'CREATE TABLE conversation_summaries(conversation_id,workspace_uris,last_modified_time,nesting_depth)',
  );
  summary
    .prepare(
      "INSERT INTO conversation_summaries VALUES ('one', ?, datetime('now'), 0)",
    )
    .run(JSON.stringify([pathToFileURL(work).href]));
  summary.close();
  const openCode = join(data, 'opencode');
  mkdirSync(openCode, { recursive: true });
  const index = new DatabaseSync(join(openCode, 'opencode.db'));
  index.exec('CREATE TABLE session(directory, time_updated, parent_id)');
  index
    .prepare('INSERT INTO session VALUES (?, ?, NULL)')
    .run(work, Date.now());
  index.close();
  // Orca lists its projects itself: this one, and one on another machine.
  const appData = join(
    profile.home,
    ...(process.platform === 'win32'
      ? ['AppData', 'Roaming']
      : process.platform === 'darwin'
        ? ['Library', 'Application Support']
        : ['.config']),
  );
  const orcaProfile = join(appData, 'orca', 'profiles', 'local-default');
  mkdirSync(orcaProfile, { recursive: true });
  const orca = new DatabaseSync(join(orcaProfile, 'profile-state.db'));
  orca.exec(
    'CREATE TABLE profile_state_documents(domain, payload); CREATE TABLE profile_state_document_parts(domain, part_key, payload)',
  );
  const added = { path: work, addedAt: 1 };
  orca.prepare("INSERT INTO profile_state_documents VALUES ('repos', ?)").run(
    JSON.stringify([
      { id: 'local', ...added },
      { id: 'remote', ...added, path: remote, connectionId: 'ssh-1' },
    ]),
  );
  orca
    .prepare(
      "INSERT INTO profile_state_document_parts VALUES ('worktreeMeta', ?, ?)",
    )
    .run(
      JSON.stringify([`local::${work}`]),
      JSON.stringify({ lastActivityAt: Date.now() }),
    );
  orca.close();
  await setSettingsTab(launched, 'projects');
  const settings = page.locator('settings-app project-finder');
  await settings.getByRole('button', { name: 'Find my projects' }).click();
  await expect(settings.locator('.project')).toHaveCount(2);
  const merged = settings
    .locator('.project')
    .filter({ hasText: basename(work) });
  await expect(merged.locator('.sources wa-icon')).toHaveCount(5);
  await expect(merged).toContainText('4 sessions');
  await page.screenshot({
    path: test.info().outputPath('settings-projects.png'),
    animations: 'disabled',
  });
  await settings.locator('#openProjects').click();
  await expect(
    rail.getByRole('button', { name: basename(work), exact: true }),
  ).toBeVisible();
  await expect(
    rail.getByRole('button', { name: basename(notes), exact: true }),
  ).toHaveCount(0);
});
