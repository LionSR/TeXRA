// `/resume` form. It lists recent executions that can be continued from the
// current chat TUI: every one but the conversation this chat is on.

import {
  historyStanding,
  listResumableCliHistoryEntries,
  type CliHistoryEntry,
} from '@cli/runtime/history';
import { EMPTY_TASK_LIST } from '@ui/copy/nestedRuns';
import { formatShortDateTime } from '@ui/formatting/dateTimeFormat';
import { rootRunId } from '../state/cliState';
import { AsyncListForm } from './_shared/ListForm';
import type { Session } from '@texra-ai/worldline';
import { type RunId, joinFacts } from '@texra-ai/worldline/schemas';

interface ResumeListFormProps {
  /** The session whose stored runs the listing reads: the chat's, here or
   *  in the service. */
  readonly session: Session;
  readonly availableRows: number;
  readonly onSelect: (value: RunId) => void;
  readonly onClose: () => void;
}

function resumeEntryDescription(entry: CliHistoryEntry): string {
  return joinFacts([
    formatShortDateTime(new Date(entry.timestamp)),
    historyStanding(
      entry.statusKey,
      entry.outcome,
      entry.continuation.kind === 'continues',
    ),
    // A chat's agent is always the assistant; a program's says which.
    entry.kind === 'task' && entry.agent,
    entry.continuation.kind === 'blocked' &&
      `cannot resume: ${entry.continuation.cause}`,
  ]);
}

export function ResumeListForm(props: ResumeListFormProps): React.JSX.Element {
  return (
    <AsyncListForm<readonly CliHistoryEntry[], RunId>
      title="/resume"
      loadingLabel="Loading history…"
      load={() =>
        listResumableCliHistoryEntries(props.session, () => rootRunId.get())
      }
      list={(entries) => ({
        items: entries.map((entry) => ({
          value: entry.id,
          // A task goes by its title; the id stays for `texra resume <id>`.
          label: entry.title,
          description: resumeEntryDescription(entry),
          disabled: entry.continuation.kind !== 'continues',
        })),
      })}
      availableRows={props.availableRows}
      emptyMessage={EMPTY_TASK_LIST.line}
      selectMarginTop={1}
      action="resume"
      onSelect={props.onSelect}
      onCancel={props.onClose}
    />
  );
}
