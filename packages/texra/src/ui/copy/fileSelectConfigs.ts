/**
 * The launcher's multi-file groups, one per document file type: the icon
 * each shows and the `Surface.launch` list it selects from. A group's
 * labels are worded from its type by the element that renders it.
 */
import type { DocumentFileType } from '@texra/shared/launcher/fileTypes';
import type { IconName } from '@ui/wa/iconNames';

/** The icon beside a file group's label. */
export const FILE_GROUP_ICONS = Object.freeze({
  input: 'file-code',
  context: 'book',
  media: 'video',
} as const satisfies Record<DocumentFileType, IconName>);

/** The `Surface.launch` field a file group's `type` names. */
export const LAUNCH_FILE_LISTS = Object.freeze({
  input: 'inputFiles',
  context: 'contextFiles',
  media: 'mediaFiles',
} as const satisfies Record<DocumentFileType, string>);
