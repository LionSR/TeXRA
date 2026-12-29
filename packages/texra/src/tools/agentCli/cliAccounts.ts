/** The account sentence on a CLI plugin's Ready line. Each CLI keeps the
 *  sign-in. This reads the address it reports, and the plan when that
 *  report names one. A read that fails becomes a sentence; it does not
 *  fail the plugin's availability check. */

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Option, Result, Schema } from 'effect';
import { Jwt } from 'effect/jose';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports
import { apiKeyEnvName, envVar } from '@texra-ai/llm';
import {
  agentHome,
  executeOutsideProject,
  homeDirectory,
  meansAbsent,
} from '@texra-ai/worldline/node';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { withLogChannel } from '@texra-ai/worldline/plugins';

const CHANNEL = 'cliAccounts';

/** How long a status command gets. The card stays Ready either way. */
const ACCOUNT_TIMEOUT_MS = 8_000;

const NOT_SIGNED_IN = 'Not signed in.';
const SIGNED_IN_WITH_KEY = 'Signed in with an API key.';
const ACCOUNT_UNREAD = 'Signed-in account could not be read.';

/** An address safe to put on the card: no whitespace, one `@`. */
const accountEmail = (value: string | null | undefined): string | undefined =>
  value != null && /^[^\s@]+@[^\s@]+$/.test(value) ? value : undefined;

const signedInAs = (email: string, via?: string): string =>
  via === undefined
    ? `Signed in as ${email}.`
    : `Signed in as ${email} (${via}).`;

/** Whether the project's environment, its `.env` included, sets `name`. */
const isSet = (name: string): Effect.Effect<boolean> =>
  Effect.map(envVar(name), (value) => Boolean(value?.trim()));

const warn = (message: string, data?: { readonly end: string }) =>
  Effect.logWarning(message).pipe(
    Effect.annotateLogs(data === undefined ? {} : { data }),
    withLogChannel(CHANNEL),
  );

// ============================================================================
// Claude Code: `claude auth status`
// ============================================================================

/** `claude auth status`. Only the fields the card uses; the rest of the
 *  report (organization ids, directories) is ignored. */
const ClaudeAuthStatus = Schema.fromJsonString(
  Schema.Struct({
    loggedIn: Schema.optional(Schema.Boolean),
    email: Schema.optional(Schema.NullOr(Schema.String)),
    subscriptionType: Schema.optional(Schema.NullOr(Schema.String)),
    planTier: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);

/** Plan names the card knows. Anything else is left off rather than shown
 *  as the CLI spelled it. `max_20x` is the more specific of the two. */
const claudePlan = (
  planTier: string | null | undefined,
  subscriptionType: string | null | undefined,
): string | undefined => {
  if (planTier === 'max_20x') return 'Max 20x';
  switch (subscriptionType) {
    case 'max':
      return 'Max';
    case 'pro':
      return 'Pro';
    case 'team':
      return 'Team';
    case 'enterprise':
      return 'Enterprise';
    default:
      return undefined;
  }
};

/** The credential a Claude Code launch uses, in the order
 *  `buildClaudeAgentEnv` takes them: the token in `CLAUDE_CODE_OAUTH_TOKEN`,
 *  the login `claude auth status` reports, then an Anthropic key. The status
 *  command sees neither the project's `.env` nor a key, so both variables are
 *  read here. A key stored in TeXRA is out of a probe's reach. */
export const claudeAccountLine = Effect.fn('cliAccounts.claude')(function* (
  binary: string,
): Effect.fn.Return<string, never, ChildProcessSpawner> {
  if (yield* isSet('CLAUDE_CODE_OAUTH_TOKEN')) return 'Signed in with a token.';
  const result = yield* executeOutsideProject([binary, 'auth', 'status'], {
    quiet: true,
    timeout: ACCOUNT_TIMEOUT_MS,
  });
  // Signed out, it exits with 1 and prints the same report.
  const status = Schema.decodeUnknownOption(ClaudeAuthStatus)(
    result.stdout.trim(),
  );
  if (Option.isNone(status)) {
    yield* warn('Claude account status could not be read', {
      end: result.end._tag,
    });
    return ACCOUNT_UNREAD;
  }
  if (status.value.loggedIn === false)
    return (yield* isSet(apiKeyEnvName('anthropic')))
      ? SIGNED_IN_WITH_KEY
      : `${NOT_SIGNED_IN} An Anthropic API key stored in TeXRA is used if there is one.`;
  const email = accountEmail(status.value.email);
  if (email !== undefined)
    return signedInAs(
      email,
      claudePlan(status.value.planTier, status.value.subscriptionType),
    );
  if (status.value.loggedIn === true) return 'Signed in.';
  return ACCOUNT_UNREAD;
});

// ============================================================================
// Codex: the email claim in `auth.json`
// ============================================================================

/** `~/.codex/auth.json` (or `CODEX_HOME`). The file also holds access and
 *  refresh tokens and may hold an API key. Those fields are not named
 *  here, so a decoded value never carries them. `id_token` is kept only
 *  long enough to read its email claim, and is never logged. */
const CodexAuthFile = Schema.fromJsonString(
  Schema.Struct({
    auth_mode: Schema.optional(Schema.NullOr(Schema.String)),
    tokens: Schema.optional(
      Schema.NullOr(
        Schema.Struct({
          id_token: Schema.optional(Schema.NullOr(Schema.String)),
        }),
      ),
    ),
  }),
);

/** The `email` claim of a JWT, or nothing when the token is not one. */
const emailFromIdToken = (
  token: string | null | undefined,
): Effect.Effect<string | undefined> =>
  Jwt.decodeUnverified(token ?? '').pipe(
    Effect.map(({ claims: { email } }) =>
      typeof email === 'string' ? accountEmail(email) : undefined,
    ),
    Effect.catchTag('JoseError', () => Effect.undefined),
  );

/** The sign-in Codex's auth file holds. `codex login status` does not name
 *  the account. */
const codexLoginLine = Effect.fn('cliAccounts.codexLogin')(
  function* (): Effect.fn.Return<string, never, FileSystem.FileSystem> {
    const home = yield* homeDirectory;
    if (home === undefined) return ACCOUNT_UNREAD;
    const root = yield* agentHome('CODEX_HOME', '.codex', home);
    const fs = yield* FileSystem.FileSystem;
    const read = yield* Effect.result(
      fs.readFileString(path.join(root, 'auth.json')),
    );
    if (Result.isFailure(read)) {
      if (meansAbsent(read.failure)) return NOT_SIGNED_IN;
      yield* warn(
        `Codex auth file could not be read: ${toErrorMessage(read.failure)}`,
      );
      return ACCOUNT_UNREAD;
    }
    const file = Schema.decodeUnknownOption(CodexAuthFile)(read.success);
    if (Option.isNone(file)) {
      yield* warn('Codex auth file could not be read');
      return ACCOUNT_UNREAD;
    }
    const via = file.value.auth_mode === 'chatgpt' ? 'ChatGPT' : undefined;
    const email = yield* emailFromIdToken(file.value.tokens?.id_token);
    if (email !== undefined) return signedInAs(email, via);
    if (via !== undefined) return 'Signed in (ChatGPT).';
    if (file.value.auth_mode === 'apikey') return SIGNED_IN_WITH_KEY;
    yield* warn('Codex auth file names no sign-in this card knows');
    return ACCOUNT_UNREAD;
  },
);

/** Whether a Codex launch runs on the key in `CODEX_API_KEY`, which
 *  `codex exec` puts before any login. */
export const codexRunsOnKey = isSet('CODEX_API_KEY');

/** The credential a Codex launch uses: that key, else what its auth file
 *  holds. */
export const codexAccountLine = Effect.fn('cliAccounts.codex')(
  function* (): Effect.fn.Return<string, never, FileSystem.FileSystem> {
    return (yield* codexRunsOnKey)
      ? SIGNED_IN_WITH_KEY
      : yield* codexLoginLine();
  },
);

/** The sign-in a Codex Cloud launch uses. Only a ChatGPT one works there:
 *  `CODEX_API_KEY` neither replaces it nor hides it. */
export const codexCloudAccountLine = Effect.fn('cliAccounts.codexCloud')(
  function* (): Effect.fn.Return<string, never, FileSystem.FileSystem> {
    const line = yield* codexLoginLine();
    return line === NOT_SIGNED_IN || line === SIGNED_IN_WITH_KEY
      ? `${line} Codex Cloud needs a ChatGPT sign-in: run \`codex login\`.`
      : line;
  },
);

// ============================================================================
// Antigravity: `agy login --status`
// ============================================================================

/** `agy login --status` prints one line: `Signed in as <email> (<method>).` */
const SIGNED_IN_LINE = /^Signed in as (\S+) \(([^)]+)\)\.$/;

/** A method label short enough to show beside the address. */
const methodLabel = (value: string): string | undefined =>
  /^[\w .+-]{1,40}$/.test(value) ? value : undefined;

/** One `agy` command to its end, kept from replacing the binary a session
 *  may be running with an update. */
export const runAgy = (
  binary: string,
  args: readonly string[],
  timeout: number,
) =>
  executeOutsideProject([binary, ...args], {
    env: { AGY_CLI_DISABLE_AUTO_UPDATE: 'true' },
    quiet: true,
    timeout,
  });

/** Who `agy login --status` says is signed in. A non-zero exit is the
 *  CLI's own "not signed in". */
export const antigravityAccountLine = Effect.fn('cliAccounts.antigravity')(
  function* (
    binary: string,
  ): Effect.fn.Return<string, never, ChildProcessSpawner> {
    const result = yield* runAgy(
      binary,
      ['login', '--status'],
      ACCOUNT_TIMEOUT_MS,
    );
    if (result.end._tag !== 'Exited') {
      yield* warn('Antigravity account status did not finish', {
        end: result.end._tag,
      });
      return ACCOUNT_UNREAD;
    }
    if (!result.success) return NOT_SIGNED_IN;
    const [, address, method] = SIGNED_IN_LINE.exec(result.stdout.trim()) ?? [];
    const email = accountEmail(address);
    if (email === undefined || method === undefined) {
      yield* warn('Antigravity account status could not be read');
      return ACCOUNT_UNREAD;
    }
    return signedInAs(email, methodLabel(method));
  },
);
