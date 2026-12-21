<script setup>
import PrReviewCard from '../.vitepress/components/PrReviewCard.vue';
</script>

# Code review

The **TeXRA Code Review** GitHub Action runs in your repository's GitHub Actions environment using provider API keys stored in your repository secrets. Your code and diffs go directly from GitHub's runner to your model provider; only a GitHub-signed workload identity is exchanged for a short-lived TeXRA GitHub App token.

Setup is three steps: install the TeXRA GitHub App, add one workflow file, and set one provider API key secret.

## What you'll see on a PR

Every PR gets a single review from `texra-ai-bot[bot]` with a top-level verdict summary and inline comments on flagged lines. Subsequent pushes to the same PR update those existing review threads in place instead of posting duplicates.

<PrReviewCard />

## How it works

If you have not used GitHub Actions before, this is how the workflow runs:

- **GitHub Actions** is GitHub's built-in automation service. You describe a
  job in a YAML file inside your repo (under `.github/workflows/`), and GitHub
  runs it on its own servers whenever the configured trigger fires—in this
  case, whenever a pull request is opened or updated.
- **The job checks out your PR and runs a model review on the diff.** It
  installs the [TeXRA CLI](./texra-cli.md), passes it the pull request diff
  along with any repository files the agent reads for context, and posts the
  result as a standard GitHub review.
- **The model call uses your API key**, stored as an encrypted repository
  secret. The diff is sent directly from GitHub's runner to your model provider
  (Anthropic, OpenAI, Google, …) without passing through a TeXRA server, and no
  TeXRA account or sign-in is required.
- **Cost:** each review is billed directly to your API key by the provider at
  standard API rates. Cost depends on the selected model and the diff size;
  typical PRs are inexpensive, whereas large diffs with flagship models cost
  more.

## What you need

- A GitHub repository you administer, with Actions enabled (default on GitHub).
- An API key from at least one model provider. Prefer open-weight options
  when you can (DeepSeek); Anthropic, OpenAI, Google, and xAI
  also work.

## Setup

1. Install the [TeXRA GitHub App](https://github.com/apps/texra-ai-bot) on the
   repository. Reviews then post as `texra-ai-bot[bot]`.
2. Add `.github/workflows/texra-code-review.yml` with the content below and
   merge it into your default branch. You can ask TeXRA in that repository
   to add the file and open the pull request for you.
3. Set **one** provider API key as a repository secret, under **Settings →
   Secrets and variables → Actions** or with `gh secret set DEEPSEEK_API_KEY`.
   Prefer an open-weight option when you can.

```yaml
name: TeXRA Code Review

on:
  pull_request:
    types: [opened, synchronize, ready_for_review, reopened]

concurrency:
  group: texra-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    # Disable without deleting the file: set repo variable TEXRA_REVIEW_ENABLED=false.
    if: ${{ vars.TEXRA_REVIEW_ENABLED != 'false' }}
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      id-token: write
    steps:
      - name: Checkout pull request
        uses: actions/checkout@v6
        with:
          # The merge ref + full history let the action compute merge-base..head.
          ref: refs/pull/${{ github.event.pull_request.number }}/merge
          fetch-depth: 0
          persist-credentials: false

      - name: Run TeXRA review
        uses: texra-ai/texra-action/review@v2
        with:
          require-write-access: 'true'
          allow-bots: dependabot[bot]
          resolve-threads: 'true'
          # Provide at least one provider key; open-weight defaults first.
          deepseek-api-key: ${{ secrets.DEEPSEEK_API_KEY }}
          google-api-key: ${{ secrets.GOOGLE_API_KEY }}
          openai-api-key: ${{ secrets.OPENAI_API_KEY }}
          anthropic-api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          xai-api-key: ${{ secrets.XAI_API_KEY }}
          # Optional: pin the review model, or the CLI version the action installs.
          # model: ${{ vars.TEXRA_REVIEW_MODEL }}
          # texra-version: ""
```

The secret names must match exactly: `DEEPSEEK_API_KEY`, `GOOGLE_API_KEY`,
`OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `XAI_API_KEY`. The action also
accepts `MOONSHOT_API_KEY`, `DASHSCOPE_API_KEY`, `MINIMAX_API_KEY`, and
`GLM_API_KEY`; for those, add the matching `moonshot-api-key`,
`dashscope-api-key`, `minimax-api-key`, or `glm-api-key` input to the review
step. TeXRA selects a model from whichever key is set. More example workflows
are in the
[`texra-ai/texra-action` examples](https://github.com/texra-ai/texra-action/tree/main/examples).

Once the workflow is on your default branch, pull requests from branches in
the same repository trigger a TeXRA review. Open the PR checks (or the
repository **Actions** tab) and select **TeXRA Code Review** to inspect a run.

::: tip
You must be able to install GitHub Apps on the repository and to add Actions
secrets. If pushing the workflow file with `gh` fails with a workflow-scope
error, run `gh auth refresh -h github.com -s workflow` and retry.
:::

::: warning Fork PRs are not reviewed
Pull requests opened from a **fork** are not reviewed. Because GitHub does not
expose repository secrets to fork workflows, the workflow has no provider API
key and skips the review without failing. If a contributor needs a TeXRA
review, push their branch to your repository (or a topic branch you control)
and reopen the PR from there.
:::

The workflow needs `permissions.id-token: write` so the action can exchange a
GitHub Actions OIDC token for a short-lived App installation token. Leave
`github-token` unset unless you intentionally override App auth.

::: tip Pin the action version for reproducible CI
`@v2` (used in the workflow above) tracks the latest v2.x release. For
reproducible CI, pin a specific release commit
(`uses: texra-ai/texra-action/review@<full-commit-sha>`) and update it
explicitly.
:::

## Picking a model

Model configuration is optional. By default, TeXRA selects a model for
whichever provider API key is set, checking providers in this order: **DeepSeek
→ Anthropic → OpenAI → Google → xAI → Moonshot → DashScope → MiniMax → GLM**.

The built-in defaults:

| Provider  | Default model  |
| --------- | -------------- |
| DeepSeek  | `deepseekproT` |
| Anthropic | `opus48T`      |
| OpenAI    | `gpt55`        |
| Google    | `gemini31p`    |
| xAI       | `grok4`        |
| Moonshot  | `kimi26T`      |
| DashScope | `qwenplus`     |
| MiniMax   | `minimaxM27`   |
| GLM       | `glm51`        |

::: warning Defaults the current CLI does not accept
Of these short names the current CLI runs only `gpt55`, `qwenplus`, and
`minimaxM27`. It reports `deepseekproT`, `opus48T`, `gemini31p`, and `kimi26T`
as `Model not found`, and `grok4` and `glm51` name retired models that cannot
be selected. With a DeepSeek, Anthropic, Google, xAI, Moonshot, or GLM key, the
review fails until the action's defaults are updated. Set `TEXRA_REVIEW_MODEL` to a current model such as `deepseek/deepseek-v4-pro`,
or set `TEXRA_REVIEW_MODEL_DEFAULTS` to a map such as
`{"xai":"xai/grok-4.7"}`, and pass the variable in the workflow file as
described below. `texra models list --all` prints every model id and whether it
can run.
:::

To override the default, add a repository **variable** under **Settings →
Secrets and variables → Actions → Variables → New repository variable**.
Variables are plain, non-secret settings:

- `TEXRA_REVIEW_MODEL`: pin one model id for every review, regardless of
  provider. Use a `provider/id` model reference, such as
  `anthropic/claude-opus-5-6` (optionally with an `@effort` suffix; see
  [AI models](./models.md)).
- `TEXRA_REVIEW_MODEL_DEFAULTS`: JSON map from provider id to default model
  id, used when you want provider-specific defaults. Example:
  `{"deepseek":"deepseek/deepseek-v4-pro","anthropic":"anthropic/claude-opus-5-6"}`. This explicitly opts
  Anthropic reviews into Opus 5.6; the action's built-in default remains `opus48T`.

The workflow above does not pass either variable yet: the `model` input is
present only as a commented-out line, and there is no `model-defaults` input.
Pass them under the review step's `with:` block:

```yaml
model: ${{ vars.TEXRA_REVIEW_MODEL }}
model-defaults: ${{ vars.TEXRA_REVIEW_MODEL_DEFAULTS }}
```

An unset variable expands to an empty string, which the action treats as "use
the default".

## Writing your own review prompt

By default, the action reviews with its bundled general-purpose prompt. If
you want reviews tailored to your project ("focus on the math", "enforce our
naming conventions", "be terse"), you can supply your own prompt file that
replaces the bundled one.

For security, **read the prompt from the trusted base branch rather than from
the PR being reviewed.** The prompt is the reviewer's instructions. If the
workflow read it from the PR's own checkout, any PR could rewrite the
instructions (for example, to "approve everything") before being reviewed. The
workflow below checks out the prompt from the PR's base commit, so changes to
the prompt file take effect only after they are merged.

1. Add your prompt at `.github/prompts/texra-code-review-prompt.md` on your
   default branch. Start from the bundled prompt in
   [`texra-ai/texra-action`](https://github.com/texra-ai/texra-action) and edit
   the review-focus parts. The prompt file fully replaces the bundled
   instructions, so keep the parts describing the expected JSON review output
   intact.
2. In the workflow, add a second checkout step after "Checkout pull request":

   ```yaml
   - name: Checkout trusted review prompt
     uses: actions/checkout@v6
     with:
       ref: ${{ github.event.pull_request.base.sha }}
       path: .trusted-review-prompt
       sparse-checkout: .github/prompts/texra-code-review-prompt.md
       sparse-checkout-cone-mode: false
       persist-credentials: false
   ```

3. Point the review step at the trusted copy by adding one input:

   ```yaml
   prompt-file: .trusted-review-prompt/.github/prompts/texra-code-review-prompt.md
   ```

To go back to the bundled prompt, remove the `prompt-file` input and the extra
checkout step.

## Pinning the TeXRA CLI version

By default the workflow installs the latest published `texra` CLI on each run.
To pin a specific version (for example, for reproducibility), add a
`texra-version` input to the review step. The workflow above includes it
as a commented-out example; uncomment it and specify a version, or read it from
a repository variable:

```yaml
texra-version: ${{ vars.TEXRA_CLI_VERSION }}
```

Then set `TEXRA_CLI_VERSION` to the version you want: a version number,
`latest`, or empty for latest. `review@v2` runs `texra run`, so it needs
`@texra-ai/cli` 0.41 or newer; don't pin an older version.

## Common controls

### Pausing reviews

Set the repository variable `TEXRA_REVIEW_ENABLED` to `false` to pause TeXRA
reviews without removing the workflow file. Set it back to anything else (or
unset it) to resume.

### Letting TeXRA resolve its own threads

With `resolve-threads: 'true'` on the review step (the workflow above
sets it), the TeXRA GitHub App can resolve fixed findings and reply to earlier threads
under the same bot identity. No personal access token is needed.

### Choosing whose PRs get reviewed

`require-write-access: 'true'` limits reviews to PRs authored by users with
write access, so outside accounts cannot spend your API budget. Allow-list
trusted bots with `allow-bots` (comma-separated). The workflow above sets
both, allowing `dependabot[bot]`.

## Troubleshooting

### My PR didn't get a review

Check the following conditions; each causes the workflow to skip the review
without failing:

1. **Is the workflow on the default branch?** PRs only trigger it once
   `.github/workflows/texra-code-review.yml` exists on your default branch
   (usually `main`), or the PR itself contains it.
2. **Is the PR from a fork?** Fork PRs are skipped because secrets are not
   shared with forks (see the warning above).
3. **Is the secret named exactly right?** A typo like `ANTHROPIC_KEY` means no
   key is found; the run logs a "no model provider API key" notice and skips.
4. **Does the PR have a merge conflict?** GitHub cannot produce a merge preview
   for conflicted PRs, so there is nothing to review. Resolve the conflict and
   push.
5. **Is `TEXRA_REVIEW_ENABLED` set to `false`?** Unset it or set it to `true`.
6. **Does the PR author have write access?** With `require-write-access`
   enabled, PRs from non-writers (and non-allow-listed bots) are skipped.

In every case the **Actions** tab shows the run (or its absence) and a notice
explaining the skip.

### The check failed

If the model provider or CLI run fails, the action fails the workflow check
instead of posting a fallback review. A failed check indicates that no review
was completed. Open the run log from the **Actions** tab to see the error.
Common causes are an expired or out-of-credit API key and provider outages. Use
**Re-run failed jobs** on the run page to try again.

## Next steps

- [TeXRA CLI](./texra-cli.md): the `texra` command the action runs.
- [The assistant and programs](./programs.md): built-in programs and chat tasks.
