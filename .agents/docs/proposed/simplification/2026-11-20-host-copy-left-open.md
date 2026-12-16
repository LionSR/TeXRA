# Host copy: open items

Date: 2026-11-20
Status: proposed
Origin: a find-simplification pass over the hosts and the UI
(`packages/texra/src/ui/`, `packages/texra/src/controllers/`,
`packages/extension/src/`, `packages/desktop/src/`, `packages/cli/src/`)
that compared string literals of four words or more, exports with no
production reader, one-caller modules and repeated blocks. This note keeps
only what that pass left open; the rest of its text is in git history.

## Open

1. **A provider's name by region reads two ways.** `getProviderDisplayName`
   (`packages/texra/src/model/providerPresentation.ts`) names Qwen
   "Bailian" when its region toggle picks the China platform; the settings
   key list, the key prompts and VS Code's key commands read it. The
   terminal's API status (`packages/cli/src/chat/tui/apiStatus.ts`) and the
   fallback name in its key form
   (`packages/cli/src/chat/tui/forms/ProviderApiKeyForm.tsx`) call llm's
   `providerDisplayName`, so one key reads "Bailian" in Settings and "Qwen"
   in the terminal. The region-aware read is an Effect over the settings
   stores, and the terminal forms render synchronously. Decision: whether
   the platform name is worth an Effect read at those sites, or whether
   "Bailian" should appear only beside the region toggle.

## Checked and left

- **`cliErrorMessage`** (`packages/cli/src/runtime/platform/logSinks.ts`)
  only returns `toErrorMessage(error)`, but inlining its calls adds files
  to `toErrorMessage`'s count in the fact-spread check. The alias is the
  CLI's one owner of how a caught failure prints; the CLI files that call
  `toErrorMessage` directly are the ones to move onto it.
- **`renderIconActionButton` and its three siblings**
  (`packages/texra/src/ui/wa/actionButtons.ts`) each forward to one base
  function, but each narrows the options type (icon-only or labelled), so
  the four names are the type check.
- **`runGuardedLatexCommand`'s `saveDocument`** varies (two commands save
  first, two read the file on disk), so it is a real option.
