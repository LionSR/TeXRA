# GitHub code review

The [TeXRA GitHub Action](https://github.com/texra-ai/texra-action) reviews pull requests in your repository. It runs on GitHub's runners with your own provider API key, and posts a review with comments on the changed lines.

## Set it up

1. Install the [TeXRA GitHub App](https://github.com/apps/texra-ai) on the repository. Reviews are posted as `texra-ai[bot]`.
2. Add a provider API key as a repository secret under **Settings → Secrets and variables → Actions**, or with `gh secret set DEEPSEEK_API_KEY`.
3. Add this file as `.github/workflows/texra-code-review.yml` and merge it into your default branch:

```yaml
name: TeXRA Code Review

on:
  pull_request:
    types: [opened, ready_for_review, reopened]

concurrency:
  group: texra-review-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  review:
    # GitHub gives no secrets to pull requests from forks.
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: write
      id-token: write
    steps:
      - uses: actions/checkout@v7
        with:
          ref: refs/pull/${{ github.event.pull_request.number }}/merge
          fetch-depth: 0
          persist-credentials: false

      - uses: texra-ai/texra-action/review@2a327e4f0419ce5a53e271611c89bc6c0268fa7d
        with:
          texra-version: '0.40.10'
          require-write-access: 'true'
          resolve-threads: 'true'
          deepseek-api-key: ${{ secrets.DEEPSEEK_API_KEY }}
```

Keep the action commit and `texra-version` as a pair. This version of the action does not work with the 1.0 terminal app.

For another provider, replace the last line with `anthropic-api-key`, `openai-api-key`, `google-api-key` or `xai-api-key` and the matching secret.

::: warning
The review agent can run shell commands on the runner, where your API key is available. `require-write-access` limits reviews to runs started by people who can write to the repository. Do not remove it from a public repository.
:::

## Adjust it

- **Review every push:** add `synchronize` to `types`. Each review is billed to your API key.
- **Choose the model:** set `model`. Use a model name from TeXRA 0.40.10, which differs from the names in [Models](./models.md).
- **Allow a bot's pull requests:** list it in `allow-bots`, for example `allow-bots: dependabot[bot]`.
- **Stop the action from answering and resolving its earlier threads:** remove `resolve-threads`.

### Use your own instructions

Point `prompt-file` at a prompt in your repository. It replaces the built-in one, so start from [the built-in prompt](https://github.com/texra-ai/texra-action/blob/main/prompts/review-default.md) and keep its output format.

Read the prompt from the base branch, so that a pull request cannot rewrite its own reviewer's instructions. Add this step after the first checkout:

```yaml
- uses: actions/checkout@v7
  with:
    ref: ${{ github.event.pull_request.base.sha }}
    path: .trusted-review
    sparse-checkout: .github/prompts/texra-code-review-prompt.md
    sparse-checkout-cone-mode: false
    persist-credentials: false
```

Then add this input to the review step:

```yaml
prompt-file: .trusted-review/.github/prompts/texra-code-review-prompt.md
```

## If no review appears

Open the run in the repository's **Actions** tab. A review is skipped or fails when:

- the pull request comes from a fork;
- the workflow is not on the default branch yet;
- the pull request has a merge conflict, so GitHub has no merged version to check out;
- the secret is missing, misnamed or out of credit;
- the account that triggered it cannot write to the repository and is not in `allow-bots`.
