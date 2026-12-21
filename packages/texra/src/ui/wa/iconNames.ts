/**
 * The icon *name* vocabulary — UI-free.
 *
 * `webAwesomeIcons.ts` pairs each of these names with a Font Awesome icon
 * definition (and imports Lit for the `waIcon` template helper), which pulls
 * ~200 FontAwesome modules plus Lit into the type graph of anything that
 * imports from it — even a bare `import type`. Code that only needs the
 * *name* union (a desktop shell state, a launcher config schema) imports it
 * from here instead.
 *
 * `webAwesomeIcons.ts` builds its `icons` map `satisfies
 * Record<(typeof ICON_NAMES)[number], FontAwesomeIconDefinition>`
 * against {@link ICON_NAMES}, so the two lists cannot drift:
 * adding, removing, or renaming a canonical icon without updating the other
 * file is a compile error, not a silent mismatch.
 */

// Canonical Font Awesome names, matching the keys of `icons` in
// `webAwesomeIcons.ts` exactly (and in the same order). Add a new icon there
// first, then mirror its key here — the `satisfies` constraint on `icons`
// turns any mismatch into a type error.
export const ICON_NAMES = Object.freeze([
  'arrow-down',
  'arrow-right',
  'arrow-rotate-left',
  'arrow-up',
  'arrow-up-right-from-square',
  'arrows-rotate',
  'backward-step',
  'bolt',
  'book',
  'box',
  'box-archive',
  'caret-down',
  'chart-pie',
  'check',
  'check-double',
  'chevron-down',
  'chevron-left',
  'chevron-right',
  'chevron-up',
  'circle',
  'circle-check',
  'circle-dot',
  'circle-exclamation',
  'circle-info',
  'circle-question',
  'circle-stop',
  'circle-user',
  'clock',
  'clock-rotate-left',
  'cloud-arrow-down',
  'cloud-arrow-up',
  'code',
  'code-branch',
  'code-compare',
  'comment',
  'comments',
  'compress',
  'copy',
  'cube',
  'database',
  'diagram-project',
  'download',
  'ellipsis',
  'eye',
  'eye-slash',
  'file',
  'file-circle-plus',
  'file-code',
  'file-export',
  'file-lines',
  'file-pdf',
  'fish',
  'floppy-disk',
  'folder',
  'folder-open',
  'folder-tree',
  'forward-step',
  'gear',
  'gem',
  'globe',
  'image',
  'key',
  'lightbulb',
  'link',
  'list-check',
  'list-ul',
  'magnifying-glass',
  'magnifying-glass-chart',
  'microphone',
  'minus',
  'pencil',
  'picture-in-picture',
  'play',
  'plus',
  'plus-minus',
  'reply',
  'right-to-bracket',
  'robot',
  'rocket',
  'rotate-right',
  'screwdriver-wrench',
  'server',
  'shield',
  'table-columns',
  'terminal',
  'thumbtack',
  'thumbtack-slash',
  'trash',
  'triangle-exclamation',
  'user',
  'video',
  'wand-magic-sparkles',
  'window-maximize',
  'wrench',
  'xmark',
  // Brand artwork is in `makerMarks.ts`.
  'brand-claude',
  'brand-copilot',
  'brand-deepseek',
  'brand-gemini',
  'brand-meta',
  'brand-minimax',
  'brand-moonshot',
  'brand-openai',
  'brand-opencode',
  'brand-orca',
  'brand-qwen',
  'brand-slack',
  'brand-xai',
  'brand-zhipu',
] as const);

/** An icon the UI toolkit can draw. */
export type IconName = (typeof ICON_NAMES)[number];
