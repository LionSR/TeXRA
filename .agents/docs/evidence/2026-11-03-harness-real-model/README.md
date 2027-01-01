# Harness real-model acceptance: status

The real-model half of the 1.0 acceptance in
the harness 1.0 PRD (`83e3e1e3:.agents/docs/proposed/architecture/2026-10-28-harness-1-release-prd.md`):
"真实模型验收至少覆盖两条受支持的模型路线". The routes, by the owner's ruling of
2026-11-03, are Anthropic and DeepSeek. No budget is set, so only small manual
runs are allowed and nothing runs in CI.

**DeepSeek has passed; Anthropic has not run.** As of 2026-11-03:

- DeepSeek (`deepseek/deepseek-flash`): every scenario passed, three times, on the
  build of #14623. The first run that reached the model, on `171aa36b38`,
  failed two of three.
- Anthropic: no `ANTHROPIC_API_KEY` is set; the run waits for the owner.

## Runs

The raw records are kept in the history of #14623 at
[`95980f4a90`](https://github.com/LionSR/TeXRA/tree/95980f4a90fa6cb5377eaa22be5b6820e79b4c5a/.agents/docs/evidence/2026-11-03-harness-real-model),
not in the current tree. Each linked `summary.md` names `171aa36b38`, the commit
the worktree was on; the runs after the first packed that commit with #14623's
changes on top, uncommitted. Runs on intermediate versions of the fix are not
kept.

| Run                            | Harness                | codemode | plugin | crash-resume  | Spend (USD) |
| ------------------------------ | ---------------------- | -------- | ------ | ------------- | ----------- |
| `deepseek-deepseek-flash-1931` | `171aa36b38`           | fail     | pass   | fail          | 0.0144      |
| `deepseek-deepseek-flash-2016` | #14623, earlier runner | pass     | pass   | pass          | 0.0124      |
| `deepseek-deepseek-flash-2018` | #14623, earlier runner | pass     | pass   | fail (runner) | 0.0134      |
| `deepseek-deepseek-flash-2021` | #14623, earlier runner | pass     | pass   | pass          | 0.0129      |
| `deepseek-deepseek-flash-2137` | #14623                 | pass     | pass   | pass          | 0.0123      |

Run `2018`'s crash-resume failed on the runner's checks, not the harness's
behavior: the model first tried `self()` out in a separate script, and the
runner counted that probe's child as a round and judged the first script as
the interrupted one. The resumed run completed, the committed children did not
run again, and the interrupted script finished. The runner now follows the
script of the run itself that was open at the kill.

What each scenario checks and how to run it:
[example README](../../../../packages/harness/example/README.md#real-model-acceptance).
