// Third-party imports
import { HashMap, Predicate } from 'effect';

// Local imports - session
import {
  ancestorRuns,
  isScratchFile,
  normalizeFilePath,
  type RunView,
  type SessionListing,
  type TranscriptView,
} from '@texra-ai/worldline/schemas';
import { normalizeToolName } from '@texra-ai/worldline/transcript';
import { fileChanges } from './fileChanges';

/** Attachments live in the transcript store, not at a project file path. */
export interface ActivityResource {
  readonly kind: 'file' | 'attachment' | 'search' | 'page';
  readonly name: string;
}

/** List attachments and web activity before workspace sources, preserving
 * first use within each group. Only successful calls count as outputs, and
 * an agent's scratch files are neither outputs nor sources. */
export function activityResources(run: RunView, transcript?: TranscriptView) {
  const outputs = new Set<string>();
  const inputs = new Set(run.inputFiles.map(normalizeFilePath));
  const sources = new Map<string, ActivityResource>();
  for (const row of transcript?.rows ?? []) {
    if (row.kind === 'user') {
      for (const media of row.media)
        sources.set(media.digest, { kind: 'attachment', name: media.name });
    }
    if (row.kind === 'webSearch') {
      const name = row.query ?? '';
      sources.set('search:' + name, { kind: 'search', name });
    }
    if (
      row.kind !== 'tool' ||
      row.model.status !== 'completed' ||
      row.log.skipped
    )
      continue;
    const { model, log } = row;
    for (const { path, deleted } of fileChanges(row)) {
      if (deleted) {
        outputs.delete(path);
        inputs.delete(path);
      } else outputs.add(path);
    }
    const tool = normalizeToolName(log.toolName);
    if (
      (tool === 'web_search' || tool === 'web_fetch') &&
      Predicate.isObject(log.input)
    ) {
      const search = tool === 'web_search';
      const name = search ? log.input.query : log.input.url;
      if (typeof name === 'string') {
        const kind = search ? 'search' : 'page';
        sources.set(kind + ':' + name, { kind, name });
      }
    }
    if (model.kind !== 'read') continue;
    for (const section of model.sections)
      if (section.kind === 'file' && section.namespace === 'workspace')
        inputs.add(normalizeFilePath(section.path));
  }
  const files = (paths: ReadonlySet<string>): ActivityResource[] =>
    Array.from(paths)
      .filter((path) => !isScratchFile(path))
      .map((name) => ({ kind: 'file', name }));
  return {
    outputs: files(outputs),
    sources: [...sources.values(), ...files(inputs)],
  };
}

/** Finished scripts alone leave no rows in Activity. */
export const hasDesktopChildren = (run: RunView): boolean =>
  run.rollup.agents > 0 || run.rollup.open > 0;

/** A desktop conversation owns work started through scripts as well as
 * its direct children. Only an agent starts another level in the tree. */
export function* desktopChildren(
  view: SessionListing,
  parent: RunView,
): Generator<RunView, void> {
  if (!hasDesktopChildren(parent)) return;
  for (const id of parent.childIds) {
    const child = HashMap.getUnsafe(view.runs, id);
    if (child.identity.kind === 'agent') {
      yield child;
    } else {
      if (child.standing.kind !== 'ended') yield child;
      yield* desktopChildren(view, child);
    }
  }
}

/** The conversations above a run, nearest first. */
export function* agentAncestors(view: SessionListing, run: RunView) {
  for (const parent of ancestorRuns(view, run))
    if (parent.identity.kind === 'agent') yield parent;
}
