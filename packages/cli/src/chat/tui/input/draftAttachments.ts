// The chat's draft: what the input shows, the content behind its chips, and
// the skills activated for the next message, as one immutable value the chat
// holds in a `SubscriptionRef`. A message is this value from the input to the
// session. An unaccepted message comes back with its attachments.
//
// The field shows large pastes and pictures as short labels. Each label is
// local to its draft until the content is expanded or two drafts are joined.
// A literal in either draft, even inside pasted text, keeps its spelling.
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

type DraftAttachment =
  | { readonly kind: 'text'; readonly content: string }
  | { readonly kind: 'image'; readonly path: string };

/** Keep each complete label as a separate part when splitting a draft. */
const CHIP_RE = /(\[(?:Pasted text #\d+(?: \+\d+ lines?)?|Image #\d+)\])/g;

function isInlineWhitespace(char: string | undefined): boolean {
  return char === ' ' || char === '\t';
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

/** Deleting the last occurrence releases the attachment. Typing its label
 *  again must never bring back a file the user removed. */
export function withText(draft: InputDraft, text: string): InputDraft {
  if (text === draft.text) return draft;
  if (text === '') return { ...EMPTY_DRAFT, skills: draft.skills };
  if (draft.attachments.size === 0 || text.startsWith(draft.text))
    return { ...draft, text };
  const visible = new Set(text.match(CHIP_RE));
  const attachments = new Map(draft.attachments);
  for (const label of attachments.keys())
    if (!visible.has(label)) attachments.delete(label);
  return { ...draft, text, attachments };
}

// Reserve literal labels before assigning any file. Text inside a long paste
// is literal, even if it happens to contain another attachment's label.
function literalLabels(drafts: readonly InputDraft[]) {
  const reserved = new Set<string>();
  for (const draft of drafts) {
    for (const label of new Set(draft.text.match(CHIP_RE))) {
      const entry = draft.attachments.get(label);
      if (!entry) reserved.add(label);
      else if (entry.kind === 'text') {
        for (const literal of entry.content.match(CHIP_RE) ?? [])
          reserved.add(literal);
      }
    }
  }
  return reserved;
}

function withAttachment(
  draft: InputDraft,
  attachment: DraftAttachment,
  label: (id: number) => string,
) {
  const reserved = literalLabels([draft]);
  let nextId = draft.nextId;
  let chip = label(nextId++);
  while (reserved.has(chip)) chip = label(nextId++);
  const attachments = new Map(draft.attachments);
  attachments.set(chip, attachment);
  return { draft: { ...draft, attachments, nextId }, chip };
}

// A retry joins two drafts. Each has its own labels, so assign their
// references before joining any text or expanding the contents of a paste.
function draftParts(current: InputDraft, ...returned: InputDraft[]) {
  const drafts = [current, ...returned];
  const reserved = literalLabels(drafts);
  const attachments = new Map<string, DraftAttachment>();
  let nextId = current.nextId;
  const parts: string[] = [];
  for (const [index, draft] of drafts.entries()) {
    if (!draft.text) continue;
    if (parts.length) parts.push('\n');
    const references = new Map<string, string>();
    for (const part of draft.text.split(CHIP_RE)) {
      if (!part) continue;
      const entry = draft.attachments.get(part);
      const existing = references.get(part);
      if (!entry || existing) {
        parts.push(existing ?? part);
        continue;
      }
      let target = part;
      if (index > 0 || reserved.has(part)) {
        do target = part.replace(/#\d+/, `#${nextId++}`);
        while (reserved.has(target));
      }
      attachments.set(target, entry);
      references.set(part, target);
      parts.push(target);
    }
  }
  return { parts, attachments, nextId };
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
  if (draft.attachments.size === 0) {
    const line = draft.text.trim();
    return { message: { draft, line, media: [] }, historyText: line };
  }
  const { parts, attachments } = draftParts(draft);
  const media = [];
  for (const [reference, entry] of attachments) {
    if (entry.kind === 'image') media.push({ path: entry.path, reference });
  }
  let line = '';
  let history = '';
  let spaceBeforeImage = false;
  for (const [index, part] of parts.entries()) {
    const entry = attachments.get(part);
    const content = entry?.kind === 'text' ? entry.content : part;
    line += content;
    if (entry?.kind === 'image') {
      spaceBeforeImage ||= isInlineWhitespace(parts[index - 1]?.at(-1));
      continue;
    }
    // Drop one separator around a removed picture. Check the original
    // part so this cannot strip indentation from pasted text.
    if (spaceBeforeImage && (part[0] === '\n' || part[0] === '\r'))
      history = history.slice(0, -1);
    history +=
      spaceBeforeImage && isInlineWhitespace(part[0])
        ? content.slice(1)
        : content;
    spaceBeforeImage = false;
  }
  return {
    message: { draft, line: line.trim(), media },
    historyText: history.trim(),
  };
}

/**
 * Restore a rejected message below whatever was typed since. Keep skills
 * activated since submission first, up to the limit for one message.
 */
export function restoreDraft(
  current: InputDraft,
  returned: InputDraft,
): InputDraft {
  const { parts, attachments, nextId } = draftParts(current, returned);
  return {
    text: parts.join(''),
    attachments,
    nextId,
    skills: [
      ...current.skills,
      ...Arr.difference(returned.skills, current.skills),
    ].slice(-ACTIVATED_SKILLS_MAX),
  };
}
