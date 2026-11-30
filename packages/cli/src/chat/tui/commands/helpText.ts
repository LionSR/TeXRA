// Grouped `/help` output for the chat TUI.
//
// The help surface renders assistant text as markdown with `breaks: false`,
// so plain newline-joined lines collapse into one paragraph. Emit real
// markdown (bold section headers + list items) so each command stays on
// its own row.

import {
  defaultShortcutModifierLabel,
  focusChordLabel,
} from '@cli/runtime/terminal/shortcutLabels';
import { AGENT_LIST } from '@ui/copy/nestedRuns';

import { textInputEditingHelp } from '../input/textInputBindings';

import type { SlashCommand, SlashCommandCategory } from './slashRegistry';
import { DETAIL_SEPARATOR } from '@texra-ai/worldline/schemas';

// Help sections in display order.
const CATEGORY_SECTIONS: ReadonlyArray<{
  readonly category: SlashCommandCategory;
  readonly label: string;
}> = [
  { category: 'session', label: 'Task' },
  { category: 'configuration', label: 'Configuration' },
  { category: 'account', label: 'Account' },
];

function commandListItem(command: SlashCommand): string {
  const aliases = (command.aliases ?? [])
    .map((alias) => ` (\`/${alias}\`)`)
    .join('');
  return `- \`/${command.name}\`${aliases}${DETAIL_SEPARATOR}${command.description}`;
}

function commandSections(commands: readonly SlashCommand[]): string[] {
  return CATEGORY_SECTIONS.flatMap(({ category, label }) => {
    const items = commands.filter((command) => command.category === category);
    return items.length === 0
      ? []
      : [[`**${label}**`, ...items.map(commandListItem)].join('\n')];
  });
}

function keyboardSection(shiftEnterNewline: boolean): string {
  // `Alt` on most platforms, `Esc` on macOS.
  const focusChord = focusChordLabel(defaultShortcutModifierLabel());
  const newline =
    shiftEnterNewline
      ? '`Shift-Enter` or `Ctrl-J` insert a newline'
      : '`Ctrl-J` inserts a newline';
  return [
    '**Keyboard**',
    '- `Enter` sends · `Shift-Tab` queues for the end of the turn · ' + newline,
    '- `↑`/`↓` browse input history · `Ctrl-R` searches history',
    // Generated from the editing keymap so this list can't drift from the
    // bindings that actually exist (see textInputBindings.ts).
    `- ${textInputEditingHelp()}`,
    '- `Esc` closes panels, returns to parent, or rejects an open prompt',
    '- `Ctrl-C` stops the active response (or exits when idle)',
    '- `Ctrl-T` opens the full output in a scrollable reader (PgUp/PgDn)',
    '- `Ctrl-O` opens script calls to inspect or skip',
    `- \`Tab\` ${AGENT_LIST.openHelp}`,
    `- \`${focusChord}\` focuses an agent by number`,
  ].join('\n');
}

/**
 * The `/help` text. `shiftEnterNewline` advertises Shift+Enter for a newline,
 * which needs the Kitty keyboard protocol; Ctrl-J works everywhere.
 */
export function formatSlashCommandHelp(
  commands: readonly SlashCommand[],
  shiftEnterNewline: boolean,
): string {
  return [
    ...commandSections(commands),
    keyboardSection(shiftEnterNewline),
    'Typing while a response is running queues a follow-up.',
    'Goal mode: press `r` on a plan to run it autonomously (commands auto-approved); press `a` to also auto-approve edits and agent work.',
  ].join('\n\n');
}
