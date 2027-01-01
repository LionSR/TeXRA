#!/usr/bin/env node
// Nothing compiles prose, so this fails when guidance names a file that is
// gone: a repository path in backticks, a relative Markdown link, or, in the
// protocol specification, a `path#name` whose file no longer holds the name.
// It imports only Node, so it runs with nothing installed.

import { existsSync, globSync, readFileSync } from 'node:fs';
import path from 'node:path';

process.chdir(path.join(import.meta.dirname, '..'));

const SPEC = 'packages/harness/docs/spec.md';
const GUIDANCE = [
  'AGENTS.md',
  'src/README.md',
  'src/test-kernel/AGENTS.md',
  'packages/*/AGENTS.md',
  'packages/extension/src/AGENTS.md',
  'packages/*/src/**/README.md',
  'packages/*/README.md',
  '.agents/docs/*.md',
  '.agents/docs/{evidence,implemented,proposed}/**/*.md',
  '.claude/skills/**/*.md',
  '.github/prompts/*.md',
  'docs/README.md',
  'docs/{architecture,dev,guide}/**/*.md',
  SPEC,
];
const REPOSITORY_PATH =
  /^(?:src|packages|docs|config|patches|scripts|supabase|\.github|\.claude|\.agents)\/[^\s<>]*$/u;
/** Built or installed, so absent from a clean checkout. */
const OUTPUT =
  /(?:^|\/)(?:dist|out|releases|node_modules|test-results)(?:\/|$)/u;
const FENCED = /^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ *\1`* *$/gmu;

const problems = [];
for (const file of globSync(GUIDANCE).toSorted()) {
  const text = readFileSync(file, 'utf8').replace(FENCED, (block) =>
    block.replaceAll(/[^\n]/gu, ''),
  );
  const report = ({ index }, problem) =>
    problems.push(
      `${file}:${text.slice(0, index).split('\n').length}  ${problem}`,
    );

  for (const match of text.matchAll(/\]\(([^)\s#?:]+)(?:[#?][^)]*)?\)/gu)) {
    const target = path.join(path.dirname(file), decodeURI(match[1]));
    if (match[1].startsWith('/')) continue;
    if (!existsSync(target) && !existsSync(`${target}.md`))
      report(match, `links to ${target}, which does not exist`);
  }

  let cited;
  for (const match of text.matchAll(/`([^`\n]+)`/gu)) {
    const [, citedPath, name] =
      (file === SPEC && /^([\w./@-]+\.\w+)?#(.+)$/u.exec(match[1])) || [];
    if (name !== undefined) {
      if (citedPath !== undefined)
        cited = REPOSITORY_PATH.test(citedPath)
          ? citedPath
          : `packages/harness/src/${citedPath}`;
      if (!existsSync(cited) || !readFileSync(cited, 'utf8').includes(name))
        report(match, `${cited} does not hold ${name}`);
      continue;
    }
    const token = match[1].replace(/:\d[\d,-]*$/u, '');
    if (REPOSITORY_PATH.test(token) && !OUTPUT.test(token))
      if (globSync(token.replace(/\/$/u, '')).length === 0)
        report(match, `${token} does not exist`);
  }
}
if (problems.length > 0) {
  console.error(`Guidance names what is not there:\n${problems.join('\n')}`);
  process.exitCode = 1;
}
