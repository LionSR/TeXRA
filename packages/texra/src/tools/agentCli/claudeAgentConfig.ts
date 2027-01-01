// Third-party imports
import { Duration, Effect, Schema } from 'effect';

// Local imports
import {
  apiKeyEnvName,
  exposeApiKey,
  apiKey,
  type SecretsFailed,
} from '@texra-ai/llm';
import { Secrets, withLogChannel } from '@texra-ai/worldline/plugins';
import { inheritedProjectEnv } from '@texra-ai/worldline/node';
import { ensureError } from '@texra-ai/worldline/schemas';
import { TEXRA_CLIENT } from '@texra/shared/constants/texraClient';

const CHANNEL = 'claudeAgent';

/** Claude Code could not be asked about its sign-in. */
class ClaudeAccountUnread extends Schema.TaggedError<ClaudeAccountUnread>()(
  'ClaudeAccountUnread',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** How long Claude Code gets to start and answer. */
const ACCOUNT_PROBE_TIMEOUT = Duration.seconds(20);

/**
 * What Claude Code reports of its own sign-in under `env`, the environment
 * its subprocess will get: the CLI is started on a prompt that never sends a
 * message, so it initializes, answers and is closed without a request to
 * Anthropic and without a session on disk. Where the credential lives (a
 * file, the macOS keychain, a helper) is the CLI's to know.
 *
 * The probe reads the user's settings, where a key helper is configured, but
 * runs no hook and connects no MCP server and no IDE. It starts a process
 * that writes Claude Code's own files under its config directory, so it is
 * asked only where a launch follows, never by a status check. `undefined`
 * when the CLI could not be asked (it did not start, or did not answer in
 * time), with a warning saying why.
 */
const readClaudeAccount = Effect.fn('readClaudeAccount')(function* (
  env: NodeJS.ProcessEnv,
  pathToClaudeCodeExecutable: string | undefined,
) {
  const unread = (cause: unknown) =>
    new ClaudeAccountUnread({ message: ensureError(cause).message, cause });
  return yield* Effect.gen(function* () {
    const { query } = yield* Effect.tryPromise({
      try: () => import('@anthropic-ai/claude-agent-sdk'),
      catch: unread,
    });
    const closed = Promise.withResolvers<void>();
    const probe = yield* Effect.acquireRelease(
      Effect.try({
        try: () =>
          query({
            // oxlint-disable-next-line require-yield -- it never yields, so no message reaches Anthropic
            prompt: (async function* () {
              await closed.promise;
            })(),
            options: {
              env: {
                ...env,
                ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
                CLAUDE_CODE_AUTO_CONNECT_IDE: '0',
              },
              persistSession: false,
              settingSources: ['user'],
              settings: { disableAllHooks: true },
              // Any Claude Code takes them this way, and they hold no secret.
              settingsDelivery: 'argv',
              allowedTools: [],
              mcpServers: {},
              strictMcpConfig: true,
              stderr: () => {},
              ...(pathToClaudeCodeExecutable
                ? { pathToClaudeCodeExecutable }
                : {}),
            },
          }),
        catch: unread,
      }),
      (opened) =>
        Effect.sync(() => {
          closed.resolve();
          opened.close();
        }),
    );
    const { account } = yield* Effect.tryPromise({
      try: () => probe.initializationResult(),
      catch: unread,
    });
    return account;
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: ACCOUNT_PROBE_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new ClaudeAccountUnread({
            message: `it did not answer within ${Duration.format(ACCOUNT_PROBE_TIMEOUT)}`,
          }),
        ),
    }),
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning(
          `Claude Code could not be asked whether it is signed in, so the Anthropic key TeXRA stores is not added to its environment: ${error.message}`,
        ).pipe(withLogChannel(CHANNEL), Effect.annotateLogs({ data: error })),
        undefined,
      ),
    ),
  );
});

/**
 * Build the env block passed to the Claude Code subprocess.
 *
 *   1. A `CLAUDE_CODE_OAUTH_TOKEN` or `claude auth login` session always wins
 *      (`readClaudeAccount` over the environment and `executable`). We
 *      strip `ANTHROPIC_API_KEY` from the subprocess env so the CLI uses the
 *      OAuth credential: an API key must never out-prioritize or shadow
 *      OAuth (the cause of spurious "Invalid API key" failures).
 *   2. Otherwise, on the CLI's word that it has no sign-in, it gets the
 *      Anthropic key every other request takes (`apiKey`: the stored one,
 *      then the environment's). When the CLI could not be asked, the
 *      environment passes through untouched and no stored key is added: a
 *      key put over a login nobody could see would bill the key instead of
 *      the subscription.
 */
export const buildClaudeAgentEnv = Effect.fn('buildClaudeAgentEnv')(function* (
  /** The `claude` binary the launch runs, or none to let the SDK find its
   *  own. */
  executable: string | undefined,
): Effect.fn.Return<NodeJS.ProcessEnv, SecretsFailed, Secrets> {
  const apiKeyVar = apiKeyEnvName('anthropic');
  // The other providers' keys stay out of the subprocess: what its tools
  // print comes back as a tool result. Its own Anthropic key is resolved below.
  const env: NodeJS.ProcessEnv = yield* inheritedProjectEnv('anthropic');
  env.CLAUDE_AGENT_SDK_CLIENT_APP = TEXRA_CLIENT.id;
  env.CLAUDE_CODE_ENABLE_TODO_TOOLS = '1';
  const oauthToken = env.CLAUDE_CODE_OAUTH_TOKEN?.trim();
  if (oauthToken) {
    env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
  } else {
    delete env.CLAUDE_CODE_OAUTH_TOKEN;
  }

  const account = oauthToken
    ? undefined
    : yield* readClaudeAccount(env, executable);
  // Claude Code names its token's source when it has one; an API key is
  // `apiKeySource`, not this.
  const source = account?.tokenSource ?? 'none';
  if (oauthToken || source !== 'none' || account?.email) {
    delete env[apiKeyVar];
    return env;
  }

  if (account === undefined) return env;

  // An unreadable secret store fails as itself, not as the "Invalid API key"
  // Claude Code would report.
  const { value } = yield* apiKey(yield* Secrets, 'anthropic');
  if (value) env[apiKeyVar] = exposeApiKey(value);
  return env;
});
