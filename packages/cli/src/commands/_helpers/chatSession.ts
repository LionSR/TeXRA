import type { RunChatInit } from '@cli/chat/tui/runChatTui';
import type { TerminalSession } from './cliCommand';

/** The interactive chat as a command's outcome: Ink and the TUI load once
 *  the command's program has finished and hands the terminal over. */
export const chatSession =
  (init: RunChatInit): TerminalSession =>
  async (runtime, context) => {
    const { runChat } = await import('@cli/chat/tui/runChatTui');
    return runChat(runtime, context, init);
  };
