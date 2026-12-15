// Per-project document metadata. Dockview owns group positions, sizes and tabs.
import { Number as Num, Schema } from 'effect';
import {
  decodingDefaultType,
  getBasename,
  PositiveIntSchema,
} from '@texra-ai/worldline/schemas';

import type { IconName } from '@ui/wa/iconNames';
import { PdfUrlSchema } from './desktopPdfMessages';
import type { SerializedDockview } from 'dockview';

export const WORKBENCH_KIND_META = Object.freeze({
  agent: Object.freeze({ icon: 'comment', label: 'Agent' }),
  files: Object.freeze({ icon: 'folder-tree', label: 'Files' }),
  editor: Object.freeze({ icon: 'file-code', label: 'Editor' }),
  terminal: Object.freeze({ icon: 'terminal', label: 'Terminal' }),
  review: Object.freeze({ icon: 'plus-minus', label: 'Review' }),
  logs: Object.freeze({ icon: 'file-lines', label: 'Logs' }),
  pdf: Object.freeze({ icon: 'file-pdf', label: 'PDF' }),
} as const satisfies Record<string, { icon: IconName; label: string }>);

export type WorkbenchKind = keyof typeof WORKBENCH_KIND_META;
/** The kinds opened bare, one tab each (a terminal one per serial). The
 *  editor and PDF tabs are each opened on the file they show. */
export type BareWorkbenchKind = Exclude<WorkbenchKind, 'editor' | 'pdf'>;
// cast: Object.keys forgets the literal keys of the const table.
const BARE_KINDS = (Object.keys(WORKBENCH_KIND_META) as WorkbenchKind[]).filter(
  (kind): kind is BareWorkbenchKind => kind !== 'editor' && kind !== 'pdf',
);
const TAB_FIELDS = { id: Schema.String, title: Schema.String };
const WorkbenchTabSchema = Schema.Union([
  Schema.Struct({ ...TAB_FIELDS, kind: Schema.Literals(BARE_KINDS) }),
  /** `target` is the document's path. */
  Schema.Struct({
    ...TAB_FIELDS,
    kind: Schema.Literal('editor'),
    target: Schema.NonEmptyString,
  }),
  /** `target` is the PDF's `file:` URL, held to the rule a `desktop:showPdf`
   *  message is, so a damaged one resets the layout as any bad field does;
   *  `build` reloads the frame when a rebuild changes it. */
  Schema.Struct({
    ...TAB_FIELDS,
    kind: Schema.Literal('pdf'),
    target: PdfUrlSchema,
    build: Schema.Number,
  }),
]);
export type WorkbenchTab = typeof WorkbenchTabSchema.Type;
/** A tab of kind `K` (a bare tab's kind narrowed to `K`). */
export type WorkbenchTabOf<K extends WorkbenchKind> = WorkbenchTab & {
  readonly kind: K;
};

// Dockview validates the complete grid when restoring it. Keep its interchange
// format intact instead of maintaining a competing tree schema.
const DockLayoutSchema = Schema.declare<SerializedDockview>(
  (value): value is SerializedDockview =>
    value !== null &&
    typeof value === 'object' &&
    'grid' in value &&
    'panels' in value,
);
export const DesktopShellStateSchema = Schema.Struct({
  projectName: decodingDefaultType(Schema.String, ''),
  sidebarCollapsed: decodingDefaultType(Schema.Boolean, false),
  sidebarWidth: decodingDefaultType(Schema.Number, 256),
  workbenchTabs: Schema.Array(WorkbenchTabSchema),
  activeTabId: Schema.optional(Schema.String),
  dockLayout: decodingDefaultType(Schema.NullOr(DockLayoutSchema), null),
  nextTerminalSerial: decodingDefaultType(PositiveIntSchema, 1),
});
export type DesktopShellState = typeof DesktopShellStateSchema.Type;

export function initialDesktopShellState(): DesktopShellState {
  return {
    projectName: '',
    sidebarCollapsed: false,
    sidebarWidth: 256,
    workbenchTabs: [
      { id: workbenchTabId('agent'), kind: 'agent', title: 'Agent' },
    ],
    activeTabId: workbenchTabId('agent'),
    dockLayout: null,
    nextTerminalSerial: 1,
  };
}

/** A workbench tab's id, which the shell's stored layout keeps: the kind,
 *  and for a kind with several tabs, its target (a terminal's serial). */
export function workbenchTabId(
  kind: WorkbenchKind,
  target?: string | number,
): string {
  return target === undefined
    ? `workbench:${kind}`
    : `workbench:${kind}:${target}`;
}

export function openWorkbenchTab(
  state: DesktopShellState,
  request:
    | { readonly kind: BareWorkbenchKind }
    | Omit<WorkbenchTabOf<'editor'>, 'id' | 'title'>
    | Omit<WorkbenchTabOf<'pdf'>, 'id'>,
): DesktopShellState {
  const serial = state.nextTerminalSerial;
  const id =
    request.kind === 'terminal'
      ? workbenchTabId(request.kind, serial)
      : workbenchTabId(
          request.kind,
          'target' in request ? request.target : undefined,
        );
  const existing = state.workbenchTabs.find((tab) => tab.id === id);
  if (existing) {
    return {
      ...state,
      activeTabId: id,
      workbenchTabs:
        request.kind !== 'pdf' ||
        existing.kind !== 'pdf' ||
        existing.build === request.build
          ? state.workbenchTabs
          : state.workbenchTabs.map((tab) =>
              tab === existing ? { ...existing, build: request.build } : tab,
            ),
    };
  }
  let tab: WorkbenchTab;
  if (request.kind === 'editor')
    tab = { id, ...request, title: getBasename(request.target) };
  else if (request.kind === 'pdf') tab = { id, ...request };
  else if (request.kind === 'terminal')
    tab = { id, kind: request.kind, title: `Terminal ${serial}` };
  else
    tab = {
      id,
      kind: request.kind,
      title: WORKBENCH_KIND_META[request.kind].label,
    };
  return {
    ...state,
    activeTabId: id,
    workbenchTabs: [...state.workbenchTabs, tab],
    nextTerminalSerial: serial + (request.kind === 'terminal' ? 1 : 0),
  };
}

export function closeWorkbenchTab(
  state: DesktopShellState,
  id: string,
): DesktopShellState {
  return {
    ...state,
    workbenchTabs: state.workbenchTabs.filter((tab) => tab.id !== id),
    activeTabId: state.activeTabId === id ? undefined : state.activeTabId,
  };
}

export function toggleSidebar(state: DesktopShellState): DesktopShellState {
  return { ...state, sidebarCollapsed: !state.sidebarCollapsed };
}
export function setSidebarWidth(
  state: DesktopShellState,
  width: number,
): DesktopShellState {
  const next = Num.clamp(Math.round(width), { minimum: 220, maximum: 480 });
  return next === state.sidebarWidth ? state : { ...state, sidebarWidth: next };
}
