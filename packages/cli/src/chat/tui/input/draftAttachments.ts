// The chat's draft: what the input shows, the content behind its chips, and
// the skills activated for the next message, as one immutable value the chat
// holds in a `SubscriptionRef`. A message is this value from the input to the
// session, and a message the session does not take comes back as the same
// value, so nothing is re-parsed on the way back.
//
// Collapsing large pastes and pasted images into compact
// `[Pasted text #N +M lines]` (`+1 line`) / `[Image #N]` chips keeps the draft readable.
// The full content lives in the draft, keyed by the exact label, and is spliced
// back in where the message is sent. Text and image chips share one `#N` id
// space so the counter never collides (mirrors Claude Code).
//
// Only the interactive input makes chips; the headless (`texra run` /
// `--print`) path has no input and never creates a placeholder, so piped
// output stays byte-identical.

import { Array as Arr } from 'effect';
import { imageChip } from '@texra/shared/utils/pastedImageName';
import {
  ACTIVATED_SKILLS_MAX,
  countLines,
  formatResultCount,
} from '@texra-ai/worldline/schemas';

/** Collapse a paste into a chip when it exceeds either bound. */
const PASTE_CHAR_THRESHOLD = 800;
const PASTE_MAX_INLINE_LINES = 2;

interface PastedTextEntry {
  readonly kind: 'text';
  readonly content: string;
}

interface PastedImageEntry {
  readonly kind: 'image';
  /** Absolute path to the on-disk image (under the run/chat storage dir). */
  readonly path: string;
}

type DraftAttachment = PastedTextEntry | PastedImageEntry;

/** A label only refers to the attachment that supplied that exact text. */
const CHIP_RE = /\[(?:Pasted text #\d+(?: \+\d+ lines?)?|Image #\d+)\]/g;

function isInlineWhitespace(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
}

function removeChipRange(input: string, start: number, end: number): string {
  const removeFollowingSpace =
    isInlineWhitespace(input[start - 1]) && isInlineWhitespace(input[end]);
  const removePrecedingSpace =
    isInlineWhitespace(input[start - 1]) &&
    (input[end] === undefined || input[end] === '\n' || input[end] === '\r');
  if (removePrecedingSpace) {
    return input.slice(0, start - 1) + input.slice(end);
  }
  return (
    input.slice(0, start) + input.slice(removeFollowingSpace ? end + 1 : end)
  );
}

export interface InputDraft {
  /** What the input shows, chips included. */
  readonly text: string;
  /** The content behind each chip. */
  readonly attachments: ReadonlyMap<string, DraftAttachment>;
  readonly nextId: number;
  /** Skills activated for the next message, by name. */
  readonly skills: readonly string[];
}

export const EMPTY_DRAFT: InputDraft = Object.freeze({
  text: '',
  attachments: new Map(),
  nextId: 1,
  skills: Object.freeze([]),
});

/** The draft with `text` typed. An emptied draft holds no chip, so it drops
 *  them; its skills stay for the next message. */
export function withText(draft: InputDraft, text: string): InputDraft {
  if (text === draft.text) return draft;
  return text === ''
    ? { ...EMPTY_DRAFT, skills: draft.skills }
    : { ...draft, text };
}

function withAttachment(
  draft: InputDraft,
  attachment: DraftAttachment,
  label: (id: number) => string,
) {
  let nextId = draft.nextId;
  let chip = label(nextId++);
  while (draft.text.includes(chip)) chip = label(nextId++);
  const attachments = new Map(draft.attachments);
  attachments.set(chip, attachment);
  return { draft: { ...draft, attachments, nextId }, chip };
}

/** Collapse large pastes. Short ones go straight into the draft. */
export function withPastedText(
  draft: InputDraft,
  content: string,
): { readonly draft: InputDraft; readonly chip: string } | undefined {
  // The chip counts LF breaks. The last line contributes only if terminated.
  const numLines =
    countLines(content) - Number(content.length > 0 && !content.endsWith('\n'));
  if (
    content.length <= PASTE_CHAR_THRESHOLD &&
    numLines <= PASTE_MAX_INLINE_LINES
  )
    return undefined;
  const extra =
    numLines === 0 ? '' : ` +${formatResultCount(numLines, 'line')}`;
  return withAttachment(
    draft,
    { kind: 'text', content },
    (id) => `[Pasted text #${id}${extra}]`,
  );
}

/** Keep a pasted image; returns the draft and the chip to insert in its text. */
export function withPastedImage(
  draft: InputDraft,
  path: string,
): { readonly draft: InputDraft; readonly chip: string } {
  return withAttachment(draft, { kind: 'image', path }, imageChip);
}

/** The skill activated for the next message, replacing one of its name;
 *  a message takes the latest `ACTIVATED_SKILLS_MAX`. */
export function withSkill(draft: InputDraft, skill: string): InputDraft {
  return {
    ...draft,
    skills: [...draft.skills.filter((s) => s !== skill), skill].slice(
      -ACTIVATED_SKILLS_MAX,
    ),
  };
}

/** The command handler and session receive the same resolved text. Keep
 * the original draft so a failed submission can restore its editable chips. */
export interface SubmittedDraft {
  readonly draft: InputDraft;
  readonly line: string;
  readonly media: readonly {
    readonly path: string;
    readonly reference: string;
  }[];
}

/** Resolve pasted content once on submit. Only the original draft names
 * attachments, never chip-like text inside a paste. Image chips survive
 * in the message, but recall cannot restore their files. */
export function resolveDraft(draft: InputDraft): {
  readonly message: SubmittedDraft;
  readonly historyText: string;
} {
  const images = new Map<string, SubmittedDraft['media'][number]>();
  const ranges: Array<{ start: number; end: number }> = [];
  const expand = (text: string): string =>
    text
      .replaceAll(CHIP_RE, (chip, start: number) => {
        const entry = draft.attachments.get(chip);
        if (entry?.kind === 'image' && text === draft.text) {
          images.set(chip, { path: entry.path, reference: chip });
          ranges.push({ start, end: start + chip.length });
        }
        return entry?.kind === 'text' ? entry.content : chip;
      })
      .trim();
  const line =
    draft.attachments.size > 0 ? expand(draft.text) : draft.text.trim();
  let history = draft.text;
  for (const { start, end } of ranges.toReversed()) {
    history = removeChipRange(history, start, end);
  }
  return {
    message: { draft, line, media: [...images.values()] },
    historyText: images.size > 0 ? expand(history) : line,
  };
}

/**
 * A message the session did not take, back in the input: its text below
 * whatever was typed since, its chips renumbered into the current draft's id
 * space, and its skills activated again unless one of the same name was
 * activated since, the latest `ACTIVATED_SKILLS_MAX` kept.
 */
export function restoreDraft(
  current: InputDraft,
  returned: InputDraft,
): InputDraft {
  const attachments = new Map(current.attachments);
  const renumbered = new Map<string, string>();
  const reserved = new Set(returned.text.match(CHIP_RE));
  for (const chip of returned.attachments.keys()) reserved.delete(chip);
  for (const chip of current.text.match(CHIP_RE) ?? []) reserved.add(chip);
  let nextId = current.nextId;
  const text = returned.text.replaceAll(CHIP_RE, (chip) => {
    const entry = returned.attachments.get(chip);
    if (!entry) return chip;
    const existing = renumbered.get(chip);
    if (existing) return existing;
    let target: string;
    do target = chip.replace(/#\d+/, `#${nextId++}`);
    while (reserved.has(target));
    attachments.set(target, entry);
    renumbered.set(chip, target);
    return target;
  });
  return {
    attachments,
    nextId,
    text:
      current.text && text ? `${current.text}\n${text}` : current.text || text,
    skills: [
      ...current.skills,
      ...Arr.difference(returned.skills, current.skills),
    ].slice(-ACTIVATED_SKILLS_MAX),
  };
}
