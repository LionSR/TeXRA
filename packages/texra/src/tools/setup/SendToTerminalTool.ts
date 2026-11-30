// Third-party imports
import { Duration, Effect, Schema } from 'effect';

// Local imports
import {
  executed,
  nullishWithDefault,
  ToolError,
  defineTool,
} from '@texra-ai/worldline/plugins';
import { TERMINAL_OUTPUT_MAX_CHARS } from '@texra/hosts/uiHosts';

// Local file imports
import { SetupPlatform } from './platform';

const DEFAULT_TIMEOUT_MS = 300_000;
const TERMINAL_NAME_PREFIX = 'TeXRA: ';

const SendToTerminalInputSchema = Schema.Struct({
  // The single non-cosmetic guard: VS Code normalizes \n / \r when typed
  // into a terminal, so a multi-line input would smuggle a second
  // command past the bash approval dialog. The agent must rewrite
  // multi-step work as a single line. Checked before the trim, so a
  // trailing newline is refused too; the approval and the terminal then
  // see the same trimmed command.
  command: Schema.String.check(
    Schema.makeFilter((s) => !/[\r\n]/.test(s), {
      message: 'command must not contain newline / carriage-return characters.',
    }),
  )
    .annotate({
      description:
        'The command to run inside the integrated terminal. One line; no embedded newlines.',
    })
    .pipe(Schema.decodeTo(Schema.Trim.check(Schema.isMinLength(1)))),
  label: nullishWithDefault(
    Schema.Trim,
    'setup',
    `Short suffix for the terminal tab name; the tool prepends "${TERMINAL_NAME_PREFIX}".`,
  ),
  timeout: nullishWithDefault(
    Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: 900_000 })),
    DEFAULT_TIMEOUT_MS,
    'Hard cap (ms) on how long to wait for the run. Defaults to 5 min.',
  ),
});

type SendToTerminalInput = typeof SendToTerminalInputSchema.Type;

const sendToTerminal = Effect.fn('SendToTerminalTool.execute')(function* (
  input: SendToTerminalInput,
) {
  const { terminal } = yield* SetupPlatform;
  if (!terminal) {
    return yield* new ToolError(
      'VS Code integrated terminal execution is unavailable in this host.',
    );
  }
  const { command } = input;
  const name = TERMINAL_NAME_PREFIX + input.label;

  const { exitCode, output, outputLost, timedOut } = yield* terminal({
    name,
    command,
    timeoutMs: input.timeout,
  }).pipe(
    // The host's own fault, reported as the tool's error rather than as an
    // `unknown` the run loop has to guess at. `terminal-unavailable` means
    // no command ran; `execution-failed` means one may have.
    Effect.catchTag('TerminalRunFailed', (failure) =>
      Effect.fail(
        new ToolError(
          failure.reason === 'terminal-unavailable'
            ? `${failure.message} The command was not run; retry, or run it yourself in a terminal.`
            : `${failure.message} Re-probe with \`probe_environment\` to see whether it took effect.`,
        ),
      ),
    ),
  );

  const exitLabel = exitCode === undefined ? 'unknown' : String(exitCode);
  const summary = timedOut
    ? `"${name}" timed out after ${Duration.format(Duration.millis(input.timeout))}`
    : `"${name}" exited ${exitLabel}`;
  const outputText = output.trim() ? `\n\n${output}` : '';
  // A lost capture must not read as a command that printed nothing.
  const lostText =
    outputLost === undefined
      ? ''
      : `\n\nOutput could not be captured${output.trim() ? ' in full' : ''} (${outputLost}); re-probe with \`probe_environment\` to see what the command did.`;

  return executed(summary + lostText + outputText, summary);
});

export const SendToTerminalTool = defineTool({
  name: 'send_to_terminal',
  // A function of scripts: offered with the script tool, never sent.
  scriptGlobal: { positional: 'command', withScript: true },
  // Offered where the host passes its terminal (VS Code).
  hostCapability: 'terminal' satisfies keyof SetupPlatform['Service'],
  description: `Run a command in a VS Code integrated terminal: use this instead of \`bash\` when the command needs a real TTY: \`sudo\` password prompts, package managers that ask for confirmation (e.g. \`brew install --cask\`), or anything that drops the user into an interactive UI. Approval reuses the regular \`bash\` approval dialog. Returns an exit code and an ANSI-stripped output tail of up to ${TERMINAL_OUTPUT_MAX_CHARS} characters when shell integration is active (bash/zsh/pwsh/fish in VS Code-launched terminals); otherwise the exit code is unknown and the result says the output could not be captured: re-probe with \`probe_environment\` to confirm what actually happened. Do NOT use this to bypass \`bash\` approvals on commands that would work in \`bash\`.`,
  schema: SendToTerminalInputSchema,
  // Approval reuses the regular bash dialog: the loop gates the command the
  // terminal receives. No cwd: the command goes to a named
  // terminal whose shell keeps its own directory, which this tool never sets.
  command: {
    text: (input: SendToTerminalInput) => input.command,
    cwd: 'unknown',
  },
  execute: sendToTerminal,
});
