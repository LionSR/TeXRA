# Security Policy

## Supported versions

TeXRA ships all three surfaces (the VS Code extension, the desktop app, and
`@texra-ai/cli`) together. TeXRA 1.0 is developed on `main`; `release/0.40` is
the maintenance line for existing 0.40 users. Only the latest release on a
supported line gets security fixes. Please upgrade before reporting — see the
[changelog](./CHANGELOG.md) for what is current.

## Reporting a vulnerability

Do not open a public issue for a security problem.

Email **contact@texra.ai** with `SECURITY` in the subject line, and include:

- what the issue is, and which surface it affects (extension, desktop, CLI, or
  the hosted services at `remote.texra.ai` used by earlier versions)
- the version you saw it on
- steps to reproduce, or a proof of concept
- the impact you believe it has

You will get an acknowledgment within 5 business days. TeXRA is a small team;
please allow time for a fix before disclosing publicly. We will tell you when a
fix ships, and will credit you in the changelog unless you would rather stay
anonymous.

## In scope

- **Credential storage and transport** — provider API keys and OAuth tokens
  in the shared credential folder (`~/.texra/secrets/`).
- **Authentication flows** — OAuth callbacks and deep links, the device-code
  flow, and the auth bridge.
- **Agent tool execution** — shell, file-write, and edit tools, including the
  per-stream approval gate and anything that bypasses it.
- **Prompt injection that escalates privilege** — content in a user's documents,
  tool results, or fetched pages that makes an agent take an action the approval
  gate should have covered.
- **Hosted services** — the anonymous usage-reporting endpoint at
  `remote.texra.ai` and the Slack relay, which current versions use, and the authentication and
  remote-agent catalog services used by earlier versions.
- **Webview and renderer isolation** — the VS Code webviews and the Electron
  renderer, including navigation policy and any path from rendered content to
  host APIs.

## Out of scope

- Findings that require an already-compromised machine, or an attacker who
  already holds the user's provider API keys.
- The behavior of third-party model providers. Report those to the provider.
- An agent producing wrong, low-quality, or unexpected content. File that as a
  bug.
- Missing hardening headers on the marketing site with no demonstrated impact.
- Automated scanner output with no accompanying analysis.

## API keys

TeXRA runs agents against model providers using your own API keys or provider
subscription credentials. Where a key lives depends on how you supplied it:

- **Entered through TeXRA** (the API keys in Settings, which
  `TeXRA: Set API Key` opens, `/key` in the terminal chat, or `texra setup`) — stored in one folder every host shares,
  `~/.texra/secrets/`, one file per key. The files are readable by your user
  alone (mode 0600, in a 0700 directory), like `~/.ssh` keys or the `gh` CLI's tokens; they are
  **not** encrypted with the OS keychain. One shared store is what lets the VS Code
  extension, the desktop app, the terminal and the background service
  (`texra service run`) use a key saved in any of them. Anyone who can read files as
  your user can read them, so protect your account and backups accordingly.
- **Supplied through the environment** — an exported variable, or a workspace
  `.env` file that TeXRA reads when a task starts (in the extension, desktop
  app, and CLI). These are read straight from the environment or `.env` file at
  request time and never enter `~/.texra/secrets/`. A `.env` file is plain text
  in your workspace, so keep it out of version control.

Either way the key is sent only to the provider.

If you think a key of yours has been exposed by TeXRA, rotate it with your
provider first, then report it.
