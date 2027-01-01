import type { IconName } from '@ui/wa/iconNames';

/**
 * The icon each recurring action shows, on every host. A button for one of
 * these actions reads its icon here, so the same action never draws two
 * icons. An action with a single home names its own icon; a status's glyph
 * is `statusGlyph` (`copy/runStatus.ts`), a log level's `copy/logLevels.ts`.
 */
export const ACTION_ICON = Object.freeze({
  /** What a task's agents and jobs are doing: open the Activity panel, or
   *  head its summary line. */
  activity: 'diagram-project',
  /** Start something new or add to a list: a task, a plugin, a file. */
  add: 'plus',
  /** An API key: set one, use your own for a call, or say one is missing. */
  apiKey: 'key',
  copy: 'copy',
  /** Delete what is stored: a task, a key, an installed plugin. */
  delete: 'trash',
  /** Close a surface, dismiss a notice or remove an entry from a list. */
  dismiss: 'xmark',
  /** Change what is written before it is sent or approved. */
  edit: 'pencil',
  export: 'file-export',
  /** Fork a task, open one of its forks, or say what a fork was cut from. */
  fork: 'code-branch',
  /** Open a guide or the documentation. */
  guide: 'book',
  /** Install an editor extension a plugin or the LaTeX tools use, or a
   *  TeXRA update. */
  install: 'cloud-arrow-down',
  /** Open an overflow menu of further actions. */
  more: 'ellipsis',
  /** Open a folder as a project in TeXRA, or the page that does. */
  openProject: 'folder-open',
  /** Open something outside TeXRA: a web page, a file's own app, a folder
   *  in the system's file manager. */
  openExternal: 'arrow-up-right-from-square',
  /** Read the current state again. */
  refresh: 'arrows-rotate',
  rename: 'pencil',
  /** Put a value back to its default. */
  reset: 'arrow-rotate-left',
  /** Do it again: retry a failed call, restart a process, update a plugin. */
  retry: 'rotate-right',
  /** Run a command in a terminal the person watches. */
  runInTerminal: 'terminal',
  search: 'magnifying-glass',
  settings: 'gear',
  signIn: 'right-to-bracket',
  stop: 'circle-stop',
  /** The task list: open it, or show it empty. */
  tasks: 'list-ul',
} as const satisfies Record<string, IconName>);
