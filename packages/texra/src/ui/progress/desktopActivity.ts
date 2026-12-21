// Third-party imports
import { HashMap, Predicate } from 'effect';

// Local imports - session
import {
  ancestorRuns,
  normalizeFilePath,
  type RunView,
  type SessionListing,
  type TranscriptView,
} from '@texra-ai/worldline/schemas';
import { normalizeToolName } from '@texra-ai/worldline/transcript';

/** Attachments live in the transcript store, not at a project file path. */
export interface ActivityResource {
  readonly kind: 'file' | 'attachment' | 'search' | 'page';
  readonly name: string;
}

/** List attachments and web activity before workspace sources, preserving
 * first use within each group. Only successful calls count as outputs. */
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
    // A tool can report edits to more than the file named in its input.
    const edits =
      log.result?.status === 'executed' ? log.result.edits : undefined;
    for (const edit of edits ?? []) outputs.add(normalizeFilePath(edit.path));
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
    for (const section of model.sections) {
      // A patch card records each change on its file, not in result.edits.
      if (section.kind === 'fileList') {
        for (const file of section.files) {
          const path = normalizeFilePath(file.path);
          if (file.note === 'delete') {
            outputs.delete(path);
            inputs.delete(path);
          } else if (file.note === 'add' || file.note === 'update') {
            outputs.add(path);
          }
        }
        continue;
      }
      if (section.kind !== 'file' || section.namespace !== 'workspace')
        continue;
      const path = normalizeFilePath(section.path);
      if (model.kind === 'read') inputs.add(path);
      else if ((model.kind === 'write' || model.isEdit) && !edits?.length)
        outputs.add(path);
    }
  }
  const file = (name: string): ActivityResource => ({ kind: 'file', name });
  return {
    outputs: Array.from(outputs, file),
    sources: [...sources.values(), ...Array.from(inputs, file)],
  };
}

/** Finished scripts alone leave no rows in Activity. */
export const hasDesktopChildren = (run: RunView): boolean =>
  run.rollup.kinds.agent > 0 || run.rollup.open > 0;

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
