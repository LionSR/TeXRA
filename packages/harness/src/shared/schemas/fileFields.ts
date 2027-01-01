import { Schema } from 'effect';
import { decodingDefault } from './schemaDefaults.js';

/** The three canonical `*Files` list fields of a run's launch, each
 *  defaulting to `[]` when absent. */
export const FileFieldsSchema = Schema.Struct({
  inputFiles: decodingDefault(Schema.Array(Schema.String), []),
  contextFiles: decodingDefault(Schema.Array(Schema.String), []),
  mediaFiles: decodingDefault(Schema.Array(Schema.String), []),
});
/** The three lists of files a child is handed. */
export type FileLists = typeof FileFieldsSchema.Type;

/** One labeled list of files. */
export interface FileGroup {
  readonly label: string;
  readonly files: readonly string[];
}

/** A launch's input, context and media files as the labeled groups every
 *  surface lists. */
export const fileGroupsOf = (lists: FileLists): readonly FileGroup[] =>
  [
    { label: 'Input', files: lists.inputFiles },
    { label: 'Context', files: lists.contextFiles },
    { label: 'Media', files: lists.mediaFiles },
  ].filter(({ files }) => files.length > 0);
