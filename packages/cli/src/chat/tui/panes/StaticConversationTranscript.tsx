// Ink appends finalized items to terminal scrollback. A different key
// replaces the previous output in the commit that prints the new items.

import path from 'node:path';

import { useMemo, useState } from 'react';
import { Result } from 'effect';
import { Box, Static, Text } from 'ink';

import { COLOR_HINT } from '@cli/tui/ui/colors';
import { TEXRA_WORDMARK } from '@cli/tui/ui/glyphs';

import {
  sessionMeta as sessionMetaSignal,
  type SessionMeta,
} from '../state/cliState';
import { runLabelOf, useRun } from '../state/sessionView';
import type { ConversationRows } from '../state/transcript';
import { useSignal } from '../state/useSignal';
import { EntryErrorBoundary } from './EntryErrorBoundary';
import {
  advanceScrollback,
  type ChatProcessFacts,
  EMPTY_SCROLLBACK,
} from './staticTranscriptRing';
import { TranscriptEntry } from './TranscriptEntry';
import { transcriptColumns } from './transcriptEntryLayout';
import { approvalPolicyLabel } from '@ui/copy/approvalPolicy';
import {
  isChildRun,
  type ApprovalPolicy,
  type RunView,
  type RunId,
} from '@texra-ai/worldline/schemas';
import {
  joinFacts,
  runNoun,
  modelSelectionLabel,
} from '@texra-ai/worldline/schemas';
import { readHomeDirectory } from '@texra-ai/worldline/node';

function shortenCwd(cwd: string): string {
  // No resolvable home: the `~` shortening is cosmetic, so show the full cwd.
  const home = Result.getOrUndefined(readHomeDirectory());
  if (home === undefined) return cwd;
  if (cwd === home) return '~';
  const sep = path.sep;
  if (cwd.startsWith(`${home}${sep}`)) {
    return `~${sep}${cwd.slice(home.length + sep.length)}`;
  }
  return cwd;
}

/** The header's identity line for the run the scrollback shows: the
 *  session's model (and coding agent, when one answers) and whether it asks
 *  before acting, or a child's name, parent and model. A child
 *  agent whose model the session view has not applied yet has none: only an
 *  agent identity carries a model (the view's `run.config` rule), so a
 *  process or workflow child paints at once. */
function headerIdentityLine(
  child: RunView | undefined,
  parent: RunView | undefined,
  meta: SessionMeta,
  approvalPolicy: ApprovalPolicy,
): string | undefined {
  if (!isChildRun(child)) {
    const model = meta.model ? modelSelectionLabel(meta.model) : '-';
    return joinFacts([
      meta.externalAgent !== undefined && `agent: ${meta.chat.label}`,
      `model: ${model}`,
      `approval: ${approvalPolicyLabel(approvalPolicy)}`,
    ]);
  }
  if (child.identity.kind === 'agent' && child.model === null) return undefined;
  // A child the view gives no model (a process) names none: the session's
  // model is another run's.
  return joinFacts([
    `${runNoun(child)}: ${child.label}`,
    `parent: ${parent === undefined ? 'main' : runLabelOf(parent)}`,
    child.modelLabel !== null && `model: ${child.modelLabel}`,
  ]);
}

function SessionHeaderBlock({
  compact,
  identityLine,
  processFacts,
  width,
}: {
  readonly compact: boolean;
  readonly identityLine: string;
  readonly processFacts: ChatProcessFacts;
  readonly width: number;
}): React.JSX.Element {
  if (compact) {
    return (
      <Box paddingX={1}>
        <Text wrap="truncate-end">
          <Text bold color={COLOR_HINT}>
            {TEXRA_WORDMARK}
          </Text>{' '}
          <Text dimColor>v{processFacts.version}</Text>{' '}
          <Text>{identityLine}</Text>
        </Text>
      </Box>
    );
  }

  return (
    <Box flexDirection="column">
      <Box
        aria-hidden
        width={width}
        borderStyle="single"
        borderTop
        borderBottom={false}
        borderLeft={false}
        borderRight={false}
        borderColor={COLOR_HINT}
      />
      <Box flexDirection="column" paddingX={1}>
        <Box gap={2}>
          <Text bold color={COLOR_HINT}>
            {TEXRA_WORDMARK}
          </Text>
          <Text dimColor>v{processFacts.version}</Text>
        </Box>
        <Box>
          <Text wrap="truncate-end">{identityLine}</Text>
        </Box>
        <Text dimColor wrap="truncate-end">
          {shortenCwd(processFacts.cwd)}
        </Text>
      </Box>
    </Box>
  );
}

export function StaticConversationTranscript({
  maxRows,
  processFacts,
  scrollbackRunId,
  transcript,
  width,
}: {
  readonly maxRows?: number;
  readonly processFacts: ChatProcessFacts;
  readonly scrollbackRunId: RunId | undefined;
  readonly transcript: ConversationRows;
  readonly width: number;
}): React.JSX.Element {
  const normalizedWidth = transcriptColumns(width);
  const sessionMeta = useSignal(sessionMetaSignal);
  const run = useRun(scrollbackRunId);
  const parent = useRun(run?.parentId ?? undefined);
  const [current, setCurrent] = useState(EMPTY_SCROLLBACK);
  const next = advanceScrollback(current, {
    maxRows,
    processFacts,
    source: transcript,
    identityLine: headerIdentityLine(
      run,
      parent,
      sessionMeta,
      processFacts.approvalPolicy(),
    ),
    width: normalizedWidth,
  });
  // Ink must see only the new rows. Adjust state before React commits the
  // children, so an effect can never print an intermediate frame.
  if (next !== current) setCurrent(next);
  const staticItems = useMemo(() => [...next.items], [next.items]);
  return (
    <Static
      key={`transcript:${next.origin}:${normalizedWidth}`}
      items={staticItems}
    >
      {(item, index) => {
        if (item.kind === 'header')
          return (
            <EntryErrorBoundary key="session-header" label="session header">
              <SessionHeaderBlock
                compact={item.compact}
                identityLine={item.identityLine}
                processFacts={item.processFacts}
                width={normalizedWidth}
              />
            </EntryErrorBoundary>
          );
        // A pre-agent local row keeps its id when it joins the real stream.
        const entry = transcript.rowAt(item.index);
        return (
          <EntryErrorBoundary key={entry.id} label={entry.kind}>
            <TranscriptEntry
              entry={entry}
              layout={item.layout}
              previousBottom={staticItems[index - 1]?.bottom}
            />
          </EntryErrorBoundary>
        );
      }}
    </Static>
  );
}
