/**
 * The evidence a real-model acceptance run writes (`acceptance.ts`): a copy
 * of each scenario's session database, and `run.json` and `summary.md` with
 * every check. See `README.md`, "Real-model acceptance".
 */
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HashMap, Effect } from 'effect';
import type { LocalSession } from '@texra-ai/worldline';
import type { RunId, ExportNode } from '@texra-ai/worldline/schemas';

/** One named check and what it saw. */
export interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly detail?: string;
}

/** What one scenario leaves for its report. */
export interface ScenarioResult {
  readonly scenario: string;
  readonly passed: boolean;
  readonly reason: string | null;
  readonly runId: string | null;
  readonly checks: readonly Check[];
  readonly costUsd: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly runs: number;
  readonly scripts: number;
  readonly failedScripts: number;
  readonly seconds: number;
}

const clip = (text: string, limit: number) =>
  text.length > limit
    ? `${text.slice(0, limit)}… [${text.length} chars]`
    : text;

/** The tool calls a run's trace records, each with how it ended. */
const callsOf = (session: LocalSession, runId: RunId) =>
  Effect.gen(function* () {
    const exported = yield* session.records.readTrace(runId);
    if (exported.status !== 'ok') return [];
    const ends = new Map<string, { status: string }>();
    for (const event of exported.trace.events)
      if (event.type === 'tool.end') ends.set(event.logId, event);
    return exported.trace.events.flatMap((event) =>
      event.type === 'tool.start'
        ? [
            {
              id: event.logId,
              tool: event.toolName,
              input: event.input,
              status: ends.get(event.logId)?.status ?? 'open',
            },
          ]
        : [],
    );
  });

/** The code of every `script` call in a conversation, in order. */
const scriptsOf = (conversation: readonly ExportNode[]): string[] =>
  conversation.flatMap((node) =>
    node.kind === 'tool-call' &&
    node.name === 'script' &&
    typeof (node.input as { code?: unknown } | null)?.code === 'string'
      ? [(node.input as { code: string }).code]
      : [],
  );

/** Copies the scenario's session database under `dir` and reads from the
 *  session what the checks look at. */
export const writeEvidence = (
  dir: string,
  session: LocalSession,
  runId: RunId,
  workspace: string,
) =>
  Effect.gen(function* () {
    const conversation = yield* session.records.readConversation(runId);
    const end = yield* session.records.readRunEnd(runId);
    const calls = yield* callsOf(session, runId);
    yield* Effect.promise(async () => {
      const storage = join(workspace, 'storage');
      for (const entry of await readdir(storage, { recursive: true }))
        if (/\.project-v\d+\.db(-wal|-shm)?$/.test(entry))
          await copyFile(
            join(storage, entry),
            join(dir, entry.replaceAll('/', '__')),
          );
    });
    return { conversation, calls, scripts: scriptsOf(conversation), end };
  });

/** Sums what every run of the session spent. */
const spendOf = (session: LocalSession) =>
  [...HashMap.values(session.view.current().listing.runs)].reduce(
    (sum, run) => ({
      costUsd: sum.costUsd + run.usage.cost,
      inputTokens: sum.inputTokens + run.usage.inputTokens,
      outputTokens: sum.outputTokens + run.usage.outputTokens,
      runs: sum.runs + 1,
    }),
    { costUsd: 0, inputTokens: 0, outputTokens: 0, runs: 0 },
  );

/** Runs one scenario's program and states its result whatever happened, a
 *  thrown error included. */
export async function runScenario(
  out: string,
  name: string,
  body: (dir: string) => Promise<Omit<ScenarioResult, 'scenario' | 'seconds'>>,
): Promise<ScenarioResult> {
  const dir = join(out, name);
  await mkdir(dir, { recursive: true });
  const started = Date.now();
  const result = await body(dir).catch(
    (error: unknown): Omit<ScenarioResult, 'scenario' | 'seconds'> => ({
      passed: false,
      reason: error instanceof Error ? error.message : String(error),
      runId: null,
      checks: [],
      costUsd: 0,
      inputTokens: 0,
      outputTokens: 0,
      runs: 0,
      scripts: 0,
      failedScripts: 0,
    }),
  );
  const full = {
    scenario: name,
    ...result,
    seconds: Math.round((Date.now() - started) / 1000),
  };
  console.log(
    `[acceptance] ${name}: ${full.passed ? 'pass' : `FAIL (${full.reason})`}`,
  );
  return full;
}

/** A scenario's result from its checks and its session's evidence. */
export const judged = (
  session: LocalSession,
  runId: RunId,
  checks: Check[],
  evidence: {
    readonly calls: readonly { tool: string; status: string }[];
    readonly scripts: readonly string[];
  },
) => {
  const failed = checks.filter((check) => !check.ok);
  return {
    passed: failed.length === 0,
    reason:
      failed.length === 0
        ? null
        : failed
            .map((check) => `${check.name}: ${check.detail ?? 'no'}`)
            .join('; '),
    runId,
    checks,
    ...spendOf(session),
    // A resumed script's card opens again under its call: count the calls
    // from the conversation, the failures from the cards.
    scripts: evidence.scripts.length,
    failedScripts: evidence.calls.filter(
      (call) => call.tool === 'script' && call.status === 'failed',
    ).length,
  };
};

export const check = (name: string, ok: boolean, detail?: unknown): Check => ({
  name,
  ok,
  ...(detail !== undefined && {
    detail:
      typeof detail === 'string' ? detail : clip(JSON.stringify(detail), 600),
  }),
});

/** What a whole run leaves: its route and every scenario's result. */
export interface RunReport {
  readonly route: string;
  readonly model: string;
  readonly started: string;
  readonly harness: string;
  readonly commit: string | null;
  readonly node: string;
  readonly runLimit: string;
  readonly skipped: string | null;
  readonly results: readonly ScenarioResult[];
}

/** Writes `run.json` and `summary.md` for a whole run under `out`. */
export async function writeReport(out: string, run: RunReport): Promise<void> {
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'run.json'), `${JSON.stringify(run, null, 2)}\n`);
  const { results } = run;
  const total = results.reduce((sum, r) => sum + r.costUsd, 0);
  await writeFile(
    join(out, 'summary.md'),
    [
      `# ${run.model}, ${run.started.slice(0, 10)}`,
      '',
      `Harness ${run.harness} from the packed tarball${run.commit ? ` at \`${run.commit.slice(0, 10)}\`` : ''}, Node ${run.node}.`,
      run.skipped
        ? `Skipped: ${run.skipped}. Nothing was sent.`
        : `Spend reported by the runs: $${total.toFixed(4)}.`,
      '',
      '| Scenario | Result | Runs | Scripts (failed) | Tokens in/out | Cost (USD) | Seconds |',
      '| --- | --- | --- | --- | --- | --- | --- |',
      ...results.map(
        (r) =>
          `| ${r.scenario} | ${r.passed ? 'pass' : 'fail'} | ${r.runs} | ${r.scripts} (${r.failedScripts}) | ${r.inputTokens}/${r.outputTokens} | ${r.costUsd.toFixed(4)} | ${r.seconds} |`,
      ),
      '',
      ...results.flatMap((r) => [
        `## ${r.scenario}`,
        '',
        ...(r.checks.length === 0 ? [`- error: ${r.reason}`] : []),
        ...r.checks.map(
          (c) =>
            `- ${c.ok ? 'pass' : 'FAIL'}: ${c.name}${c.ok || c.detail === undefined ? '' : ` (${c.detail.replaceAll('|', '/')})`}`,
        ),
        '',
      ]),
    ].join('\n'),
  );
}
