/**
 * Path normalization and utility functions.
 */

// Standard library imports
import * as path from 'node:path';

import { normalize } from 'pathe';

// Local imports - path basics
import { normalizeFilePath } from './pathBasics.js';

/**
 * Get path segments as an array.
 * Only converts backslashes — does NOT resolve '..' so callers can detect
 * traversal attempts (e.g. `assertNoParentTraversal`'s `includes('..')`).
 * It also trims its input, so a caller that must keep a leading or trailing
 * space in a name (hidden-file and excluded-directory checks, published
 * artifact paths) cannot route through it; those call sites split on their
 * own, and each handles `..` its own way on purpose.
 */
export function getPathSegments(input: string): string[] {
  if (!input || input === '.') {
    return [];
  }
  return normalizeFilePath(input.trim()).split('/').filter(Boolean);
}

/**
 * Convert a path to POSIX style (forward slashes, collapsed separators,
 * resolved `.` and `..`). Names keep their spaces: a caller with typed text
 * trims it before resolving.
 */
export function toPosixPath(relativePath: string): string {
  if (!relativePath || relativePath === '.') {
    return '.';
  }
  return normalize(relativePath).split('/').filter(Boolean).join('/');
}

/**
 * True if a `path.relative` result climbs out of the base it was taken from.
 *
 * The `'..'` case must be matched as a whole segment: a plain
 * `startsWith('..')` also matches a first segment that merely begins with two
 * dots, so an in-root file honestly named `..notes.md` reads as an escape and
 * every containment check refuses it. Separators are the platform's, matching
 * what `path.relative` returns.
 */
export function escapesRoot(relativePath: string): boolean {
  return relativePath === '..' || relativePath.startsWith(`..${path.sep}`);
}

/**
 * True if `target` is `base` itself or a descendant of it.
 * Computed via path.relative — works for both absolute and relative inputs
 * as long as both are resolved the same way by the caller.
 */
export function isPathWithin(base: string, target: string): boolean {
  return relativeWithin(base, target) !== undefined;
}

/**
 * The POSIX path of `target` relative to `base`, `''` for `base` itself, or
 * `undefined` when `target` is outside it. Both are resolved the same way by
 * the caller, as for `isPathWithin`.
 */
export function relativeWithin(
  base: string,
  target: string,
): string | undefined {
  const relativePath = path.relative(base, target);
  return escapesRoot(relativePath) || path.isAbsolute(relativePath)
    ? undefined
    : normalizeFilePath(relativePath);
}

/**
 * True if `a` and `b` name the same path under this platform's path rules:
 * both resolved, and compared without case on Windows (`path.relative`
 * folds case there).
 */
export function isSamePath(a: string, b: string): boolean {
  return path.relative(a, b) === '';
}

/**
 * True if `target` is a strict descendant of `base` (excludes `target === base`).
 */
export function isStrictlyWithin(base: string, target: string): boolean {
  const relativePath = relativeWithin(base, target);
  return relativePath !== undefined && relativePath !== '';
}
