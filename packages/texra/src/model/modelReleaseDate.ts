// Dates for unpinned model IDs from https://models.dev/api.json (release_date).
// The llm-zoo source.verified field dates a documentation check, not a release.
const RELEASES: Readonly<Record<string, string>> = Object.freeze({
  'anthropic/claude-fable-5-1': '2026-09-01',
  'anthropic/claude-fable-5-2': '2026-11-09',
  'anthropic/claude-haiku-5-5': '2026-10-07',
  'anthropic/claude-mythos-5-1': '2026-09-01',
  'anthropic/claude-mythos-5-2': '2026-11-09',
  'anthropic/claude-opus-5-5': '2026-09-22',
  'anthropic/claude-opus-5-6': '2026-12-21',
  'anthropic/claude-sonnet-5-5': '2026-09-28',
  'anthropic/claude-sonnet-5-6': '2026-12-21',
  'dashscope/qwen3.7-plus': '2026-06-02',
  'dashscope/qwen3.8-flash': '2026-08-26',
  'dashscope/qwen3.8-max': '2026-08-03',
  'dashscope/qwen3.8-omni-flash': '2026-09-17',
  'dashscope/qwen4-35b-a3b': '2026-12-04',
  'dashscope/qwen4-max': '2026-11-16',
  'deepseek/deepseek-flash': '2026-12-14',
  'deepseek/deepseek-v4-pro': '2026-08-13',
  'glm/glm-5.3': '2026-08-14',
  'glm/glm-5.4': '2026-11-23',
  'google/gemini-3.1-pro-preview': '2026-02-19',
  'google/gemini-3.5-flash-lite': '2026-07-21',
  'google/gemini-3.8-flash': '2026-09-02',
  'google/gemini-4-carbon': '2026-11-10',
  'google/gemini-4-hydrogen': '2026-11-12',
  'google/gemini-4-neon': '2026-11-18',
  'google/gemini-helium': '2026-12-18',
  'meta/muse-ember-1.0': '2026-11-09',
  'meta/muse-ember-1.1': '2026-12-08',
  'meta/muse-spark-1.3': '2026-09-02',
  'meta/muse-wonder-1.0': '2026-10-12',
  'minimax/MiniMax-M3': '2026-06-01',
  'minimax/MiniMax-M3.1-Flash': '2026-10-19',
  'minimax/MiniMax-M4': '2026-12-03',
  'minimax/MiniMax-M4-Highspeed': '2026-12-14',
  'moonshot/kimi-k3': '2026-07-16',
  'moonshot/kimi-k3.1-pro': '2026-10-23',
  'moonshot/kimi-k3.1-pro-highspeed': '2026-10-23',
  'openai/gpt-5.6-terra': '2026-07-09',
  'openai/gpt-6-luna': '2026-09-22',
  'openai/gpt-6.1-sol': '2026-09-29',
  'openai/gpt-6.1-terra': '2026-10-26',
  'openai/gpt-6.2-astra': '2026-11-17',
  'openai/gpt-6.2-sol': '2026-11-17',
  'openai/gpt-6.3-astra': '2026-12-11',
  'xai/grok-4.7': '2026-09-21',
});

interface DatedModel {
  readonly ref: string;
  readonly id: string;
}

/** ISO date of a catalog release. Dated snapshots carry their own date. */
export function modelReleaseDate(model: DatedModel): string {
  const snapshot = /-(\d{4})-?(\d{2})-?(\d{2})$/.exec(model.id);
  return snapshot ? snapshot.slice(1).join('-') : (RELEASES[model.ref] ?? '');
}

/** Sorts models newest release first, undated ones last. */
export const byNewestRelease = (a: DatedModel, b: DatedModel): number =>
  modelReleaseDate(b).localeCompare(modelReleaseDate(a));
