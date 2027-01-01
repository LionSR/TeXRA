/** Onboarding copy the extension and desktop welcome page, the walkthrough and
 *  the CLI's first-run panel share. A host's own next step stays in the host. */

import type { GettingStartedAction } from '@texra/shared/session/hostRequest';
import type { HistorySource } from '@texra/shared/session/hostSnapshot';
import type { IconName } from '@ui/wa/iconNames';

/** The credential prompt's name: the CLI's connect panel's title, and what
 *  the extension's welcome view and status bar call the step. */
export const ONBOARDING_CARD_TITLE = 'Connect a model';

/** The title of the first-run page and of the CLI's first-run panel. */
export const WELCOME_TITLE = 'Welcome to TeXRA';

/**
 * What TeXRA is, in one line, wherever a first impression forms.
 */
export const TEXRA_TAGLINE = 'Open a direction. Grow a civilization.';

/** What an own API key connects, on the welcome page's key row and in the
 *  terminal's connect panel: one short line. */
export const API_KEY_CHOICE_DESCRIPTION =
  'Anthropic, OpenAI, Google, DeepSeek, and more';

/** The two ways to connect a model, in the setup pill's tooltip and the
 *  CLI's first-run panel. */
export const ONBOARDING_WAYS = 'Connect a subscription or add an API key.';

/**
 * The API-key banner: shown once a task has finished and no sign-in or API
 * key can reach a model now; before that, the card above is the one prompt.
 * It says what is true now, not that a credential was lost: a task may have
 * finished on a route the check does not count.
 */
export const CREDENTIAL_LOST_NOTICE =
  'No model is available. Connect a subscription or add an API key to continue.';

/** The quiet way past the page without a model: persists the shared
 *  declined flag. */
export const ONBOARDING_CHOICE_SKIP_LABEL = 'Skip for now';

/**
 * The handoff sentence: a credential just landed and the setup assistant
 * owns the next step. The CLI prints it as a transcript notice when the setup
 * agent takes over the first-run session; the extension/desktop welcome page
 * shows it on its Run Setup Assistant button.
 */
export const ONBOARDING_SETUP_HANDOFF =
  "You're starting with the setup assistant: it checks your environment and helps you run your first task.";

/** Button label and leading icon for each project-starter action. */
export const GETTING_STARTED_ACTION_PRESENTATION = Object.freeze({
  cloneOverleaf: Object.freeze({ label: 'Import Overleaf', icon: 'download' }),
  downloadArxiv: Object.freeze({ label: 'Import arXiv', icon: 'download' }),
} as const satisfies Record<
  GettingStartedAction,
  { readonly label: string; readonly icon: IconName }
>);

/** The agents whose local history TeXRA checks for folders, as
 *  a person knows them. */
export const HISTORY_SOURCE_NAMES = Object.freeze({
  'claude-code': 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  'kimi-code': 'Kimi Code',
  grok: 'Grok',
  opencode: 'OpenCode',
  orca: 'Orca',
} as const satisfies Record<HistorySource, string>);
