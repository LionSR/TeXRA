// Third-party imports
import {
  applyPatch,
  diffLines,
  reversePatch,
  structuredPatch,
  type StructuredPatchHunk,
} from 'diff';
import { Duration, Effect, Number as Num } from 'effect';

// Local imports - common
import { withLogChannel } from '@logger/effectLog';
import { formatHunkLines, type LineChanges } from '@shared/schemas';
import { countLines } from '@utils/text/stringUtils';

const CHANNEL = 'unifiedDiff';

/** Unchanged lines kept on each side of a change, matching `diff -u`. */
const DIFF_CONTEXT_LINES = 3;

/**
 * Upper bound on a single diff computation.
 *
 * jsdiff has no default bound, so without this a pathological pair of large,
 * wholly-dissimilar documents could occupy the event loop indefinitely.
 */
const DIFF_TIMEOUT_MS = 5000;

/** Split text into lines, dropping the empty entry after a trailing newline. */
function toLines(text: string): string[] {
  if (text === '') return [];
  return (text.endsWith('\n') ? text.slice(0, -1) : text).split('\n');
}

/**
 * One diff pass: its hunks, and — when the pass hit its bound — the warning
 * naming why the hunks are a whole-file replacement.
 */
export interface DiffHunks {
  readonly hunks: StructuredPatchHunk[];
  readonly timeout: string | undefined;
}

/** Lines with their terminators, so a missing final newline is a change. */
function toTerminatedLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

/** One changed region of a base text: base lines `[start, end)` replaced. */
interface Replacement {
  readonly start: number;
  readonly end: number;
  readonly lines: readonly string[];
}

/**
 * The regions `next` changes in `base`, aligned by the line diff every
 * rendered diff uses, or `undefined` past its bound.
 */
function replacementsOf(base: string, next: string): Replacement[] | undefined {
  const changes = diffLines(base, next, { timeout: DIFF_TIMEOUT_MS });
  if (changes === undefined) return undefined;
  const replacements: Replacement[] = [];
  let at = 0;
  let open: { start: number; end: number; lines: string[] } | undefined;
  for (const change of changes) {
    if (!change.added && !change.removed) {
      if (open) replacements.push(open);
      open = undefined;
      at += change.count;
      continue;
    }
    open ??= { start: at, end: at, lines: [] };
    if (change.removed) {
      at += change.count;
      open.end = at;
    } else {
      for (const line of toTerminatedLines(change.value)) open.lines.push(line);
    }
  }
  if (open) replacements.push(open);
  return replacements;
}

/**
 * The base span a region could occupy under any equally good alignment:
 * it slides across a neighbouring line equal to the line it would wrap
 * around, on each side it removes and on each side it adds.
 */
function slideSpan(
  base: readonly string[],
  { start, end, lines }: Replacement,
): { readonly start: number; readonly end: number } {
  const removes = end > start;
  const adds = lines.length > 0;
  let left = 0;
  while (
    start - left > 0 &&
    (!removes || base[start - left - 1] === base[end - left - 1]) &&
    (!adds ||
      base[start - left - 1] ===
        lines[lines.length - 1 - (left % lines.length)])
  ) {
    left += 1;
  }
  let right = 0;
  while (
    end + right < base.length &&
    (!removes || base[end + right] === base[start + right]) &&
    (!adds || base[end + right] === lines[right % lines.length])
  ) {
    right += 1;
  }
  return { start: start - left, end: end + right };
}

/**
 * The edit from `oldText` to `newText` applied onto `targetText`, a version
 * of the file that moved on meanwhile, or `undefined` when it does not apply.
 * A three-way merge by position in `oldText`: both sides' changed regions
 * are located there, and a conflict is any pair that overlaps or touches
 * under some placement either region could equally have had, so neither an
 * ambiguous alignment nor a duplicate of the edited lines elsewhere can move
 * the edit. A diff that runs past {@link DIFF_TIMEOUT_MS} is a conflict too.
 */
export function mergeEditOnto(
  oldText: string,
  newText: string,
  targetText: string,
): string | undefined {
  const base = toTerminatedLines(oldText);
  const ours = replacementsOf(oldText, newText);
  const theirs = replacementsOf(oldText, targetText);
  if (ours === undefined || theirs === undefined) return undefined;
  const oursSpans = ours.map((mine) => slideSpan(base, mine));
  const clash = theirs.some((other) => {
    const span = slideSpan(base, other);
    return oursSpans.some(
      (mine) => mine.start <= span.end && span.start <= mine.end,
    );
  });
  if (clash) return undefined;
  const merged: string[] = [];
  let at = 0;
  for (const change of [...ours, ...theirs].toSorted(
    (a, b) => a.start - b.start,
  )) {
    for (const line of base.slice(at, change.start)) merged.push(line);
    for (const line of change.lines) merged.push(line);
    at = change.end;
  }
  for (const line of base.slice(at)) merged.push(line);
  return merged.join('');
}

/**
 * Unified-diff hunks between two texts — the one diff engine behind every
 * count, every rendered diff body, and every patch note in the product.
 *
 * On timeout this reports a whole-file replacement rather than an empty diff:
 * "everything changed" is a true (if verbose) description of the edit, while
 * an empty hunk list would read as "nothing changed". The returned `timeout`
 * names the cause, and the caller that owns the edit reports it through
 * {@link reportDiffTimeout}, so a degraded diff is never silent.
 */
export function buildDiffHunks(oldText: string, newText: string): DiffHunks {
  // The file names only appear in the `---`/`+++` header, which callers that
  // want one build themselves from a path they already hold.
  const patch = structuredPatch('a', 'b', oldText, newText, '', '', {
    context: DIFF_CONTEXT_LINES,
    timeout: DIFF_TIMEOUT_MS,
  });
  if (patch) return { hunks: patch.hunks, timeout: undefined };

  const oldLines = toLines(oldText);
  const newLines = toLines(newText);
  const hunk: StructuredPatchHunk = {
    oldStart: 1,
    oldLines: oldLines.length,
    newStart: 1,
    newLines: newLines.length,
    lines: [
      ...oldLines.map((line) => `-${line}`),
      ...newLines.map((line) => `+${line}`),
    ],
  };
  return {
    hunks: [hunk],
    timeout:
      `Diff exceeded ${Duration.format(Duration.millis(DIFF_TIMEOUT_MS))} ` +
      `(${oldLines.length} → ${newLines.length} lines); ` +
      `reporting it as a whole-file replacement.`,
  };
}

/** Warn that a diff pass fell back to a whole-file replacement, if it did. */
export function reportDiffTimeout(
  timeout: string | undefined,
): Effect.Effect<void> {
  return timeout === undefined
    ? Effect.void
    : Effect.logWarning(timeout).pipe(withLogChannel(CHANNEL));
}

/** A hunk as its readers see it: jsdiff's, or one carried as data. */
export type Hunk = Readonly<Omit<StructuredPatchHunk, 'lines'>> & {
  readonly lines: readonly string[];
};

/**
 * `text` with the edit `hunks` describe taken back out, or `undefined` when
 * the lines the edit wrote are no longer there as it left them. The hunks'
 * own context finds the place, so a change elsewhere in the file since the
 * edit does not stop this, and no copy of the file from before is needed.
 */
export function undoHunks(
  text: string,
  hunks: readonly Hunk[],
): string | undefined {
  const undone = applyPatch(
    text,
    reversePatch({
      oldFileName: undefined,
      newFileName: undefined,
      oldHeader: undefined,
      newHeader: undefined,
      hunks: hunks.map((hunk) => ({ ...hunk, lines: [...hunk.lines] })),
    }),
  );
  return undone === false ? undefined : undone;
}

/** Added/removed line counts applied over hunks a caller already holds. */
export function countLineChanges(hunks: readonly Hunk[]): LineChanges {
  let added = 0;
  let removed = 0;
  for (const hunk of hunks) {
    for (const line of hunk.lines) {
      if (line.startsWith('+')) added += 1;
      else if (line.startsWith('-')) removed += 1;
    }
  }
  return { added, removed };
}

/**
 * The 0-based line of `proposed` where the first of `hunks` (its diff from
 * some original) changes it, which a diff view scrolls to; null when there
 * is no change.
 */
export function firstChangedLine(
  hunks: readonly Hunk[],
  proposed: string,
): number | null {
  const [hunk] = hunks;
  if (!hunk) return null;

  const lastProposedLine = Math.max(countLines(proposed) - 1, 0);
  let line = hunk.newStart;
  for (const text of hunk.lines) {
    const marker = text.at(0);
    if (marker === '+') return Math.min(line - 1, lastProposedLine);
    // A deletion has no line of its own in the proposed text; reveal the
    // position it was removed from.
    if (marker === '-') {
      return Num.clamp(line - 1, { minimum: 0, maximum: lastProposedLine });
    }
    line += 1;
  }
  return Num.clamp(hunk.newStart - 1, {
    minimum: 0,
    maximum: lastProposedLine,
  });
}

/**
 * Unified-diff body between two texts (`text` is undefined when they are
 * identical), with the pass's {@link DiffHunks.timeout} for the caller to
 * report.
 *
 * Carries no `---`/`+++` file header: every consumer already names the file in
 * its own surrounding prose.
 */
export function unifiedDiffText(
  oldText: string,
  newText: string,
): { readonly text: string | undefined; readonly timeout: string | undefined } {
  if (oldText === newText) return { text: undefined, timeout: undefined };
  const { hunks, timeout } = buildDiffHunks(oldText, newText);
  const text = hunks.length > 0 ? formatHunkLines(hunks).join('\n') : undefined;
  return { text, timeout };
}
