/**
 * Canonical onboarding-funnel copy: one funnel, three surfaces.
 *
 * The extension/desktop welcome page and the walkthrough import these strings
 * instead of paraphrasing each other, so the choice order can never drift
 * between surfaces; the CLI's "Connect a model" panel shares the
 * subscriptions' connect rows (`accountAuth.ts`) and the key choice's
 * description, and labels the key
 * choice as its own `/key` row does.
 * Surface-specific hints (e.g. "run `texra auth chatgpt login`" vs. a settings link) stay
 * in the surface that owns them.
 *
 * Where a choice names one of the two ways model calls are paid for, the name
 * comes from `modelAccess.ts` so the welcome page and the model-access
 * setting cannot call the same choice two different things.
 */

import type { GettingStartedAction } from '@texra/shared/session/hostRequest';
import type { HistorySource } from '@texra/shared/session/hostSnapshot';
import type { IconName } from '@ui/wa/iconNames';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SUBSCRIPTION_AUTH_COPY } from './accountAuth';
import { OWN_API_KEYS } from './modelAccess';

/** The credential prompt's name: the CLI's connect panel's title, and what
 *  the extension's welcome view and status bar call the step. */
export const ONBOARDING_CARD_TITLE = 'Connect a model';

/** The extension/desktop first-run page's title. */
export const WELCOME_TITLE = 'Welcome to TeXRA';

/**
 * What TeXRA is, in one line, wherever a first impression forms.
 */
export const TEXRA_TAGLINE = 'Your AI theorist. Hand it the problem.';

/** The ChatGPT subscription's connect row, as the terminal's connect panel
 *  words it. */
export const ONBOARDING_CHOICE_CHATGPT = SUBSCRIPTION_AUTH_COPY.chatgpt.connect;

/**
 * The own-keys choice. Same name as the model-access setting's option, so the
 * terminal's connect panel and the settings radio group cannot drift apart.
 * The description is also the welcome page's key row; it stays short because
 * a choice shows one line.
 */
export const ONBOARDING_CHOICE_API_KEY = {
  label: OWN_API_KEYS.option.label,
  description: 'Anthropic, OpenAI, Google, DeepSeek, and more',
} as const;

/** The two ways to connect a model, as every first-run surface names them. */
export const ONBOARDING_WAYS = 'Sign in with ChatGPT or add an API key.';

/**
 * The API-key banner: shown once a task has finished and no sign-in or API
 * key can reach a model now; before that, the card above is the one prompt.
 * It says what is true now, not that a credential was lost: a task may have
 * finished on a route the check does not count.
 */
export const CREDENTIAL_LOST_NOTICE =
  'No ChatGPT sign-in or API key can reach a model right now. Connect a model to continue.';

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
  createSampleProject: Object.freeze({
    label: 'Create sample project',
    icon: 'file-circle-plus',
  }),
  cloneOverleaf: Object.freeze({
    label: 'Import Overleaf',
    icon: 'cloud-arrow-down',
  }),
  downloadArxiv: Object.freeze({ label: 'Import arXiv', icon: 'download' }),
} as const satisfies Record<
  GettingStartedAction,
  { readonly label: string; readonly icon: IconName }
>);

/** The welcome page's link to the host's getting-started guide. */
export const ONBOARDING_OPEN_WALKTHROUGH = Object.freeze({
  label: 'Open walkthrough',
  icon: ACTION_ICON.guide,
} as const satisfies { readonly label: string; readonly icon: IconName });

/** The agents whose local history TeXRA checks for folders, as
 *  a person knows them. */
export const HISTORY_SOURCE_NAMES = Object.freeze({
  'claude-code': 'Claude Code',
  codex: 'Codex',
  antigravity: 'Antigravity',
  'kimi-code': 'Kimi Code',
  grok: 'Grok',
  opencode: 'OpenCode',
} as const satisfies Record<HistorySource, string>);

export const HISTORY_SOURCES = new Intl.ListFormat('en').format(
  Object.values(HISTORY_SOURCE_NAMES),
);
