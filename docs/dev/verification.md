# Manual verification

Use this after a change to shared UI (`packages/texra/src/ui/`,
`packages/extension/src/common/webview/`, `packages/desktop/src/renderer/`) to
confirm that each surface still mounts in both hosts.

The desktop suite covers its app automatically:

```bash
corepack pnpm --filter @texra/desktop test:e2e
```

Nothing covers what the VS Code webviews draw. `npm run test:vscode` checks that
the extension activates and opens its tabs
([activation smoke test](./vscode-activation-smoke.md)); the rest is by hand.

## PR review automation

The `TeXRA Code Review` workflow runs the external `texra-ai/texra-action`
action and checks out the in-repo review prompts from the base commit, so a
pull request that edits `.github/workflows/texra-code-review.yml` or
`.github/prompts/` never executes untrusted automation from the PR branch
itself.

If GitHub refuses to run a self-editing workflow, or if the provider-side review
service is unavailable, apply the `status:blocked-external` label and leave a
PR comment recording:

- the blocked check or run URL,
- why the failure is external to the proposed code,
- which human-reviewed files replace the missing automated review, and
- which local and CI checks are green.

Only merge such a PR when that comment is present and a maintainer has reviewed
the changed automation or prompt files directly.

## Surfaces to confirm by hand

| Surface              | Extension (VS Code)                                                                               | Desktop (Electron)                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| New task (main view) | Open the TeXRA sidebar; the New task view renders with the model picker and instruction composer. | `pnpm --filter @texra/desktop dev` and confirm the New task view mounts.                                    |
| Tasks view           | Run a tiny task; the Tasks view shows the run streaming live.                                     | Run a tiny task; it appears under its project and streams live.                                             |
| Settings tabs        | Open `TeXRA: Open Settings`; open every tab (`SETTINGS_TAB_ORDER`).                               | Open Settings; open every tab.                                                                              |
| Welcome page         | With no model connected, the TeXRA view shows the welcome page.                                   | The same page shows in the task area.                                                                       |
| Command palette      | VS Code's native palette (`Cmd/Ctrl+Shift+P`) lists `TeXRA: …` commands.                          | The renderer's palette (`Cmd/Ctrl+K`) lists the same actions.                                               |
| Theme switching      | Toggle VS Code light/dark/HC; the webviews follow within ~200ms.                                  | Toggle the OS theme; the renderer follows within ~200ms (`nativeTheme` 'updated' → `applyHostBodyTheme()`). |
| Files                | VS Code's own explorer.                                                                           | The files pane lists the project and opens a file.                                                          |

## Files that should never diverge between hosts

These have been consolidated and must stay shared. If you find yourself
re-implementing one of these per host, push the new code into
`packages/texra/src/ui/wa/` instead.

- Theme body classes + WA color scheme: `packages/desktop/src/renderer/hostTheme.ts`
- WA color scheme observer: `packages/texra/src/ui/wa/waColorScheme.ts`
- Action button helper: `packages/texra/src/ui/wa/actionButtons.ts`
- Empty state helper: `packages/texra/src/ui/wa/emptyState.ts`
- Persisted state: `packages/texra/src/ui/progress/PersistedState.ts`
- Host bridge: `packages/texra/src/shared/hostBridge.ts`
- Settings tabs: `packages/texra/src/shared/settingsView/settingsTarget.ts` (`SETTINGS_TAB_ORDER`)
