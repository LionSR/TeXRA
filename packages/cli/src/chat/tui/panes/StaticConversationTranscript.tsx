// Session header plus finalized transcript entries. The header is the first
// static row for the active scrollback owner; finalized entries append after it
// in ordinary terminal scrollback through Ink `<Static>`. On a width change,
// the width-qualified Static identity remounts these same items so patched Ink
// can replace its accumulated static output with the new geometry. What the
// retained tail contains, what it costs and when it moves to a new origin
// lives in `staticTranscriptRing.ts`; the chat holds it in one
// `SubscriptionRef`.

import path from 'node:path';

import { useLayoutEffect, useMemo, useRef } from 'react';
import { Result, SubscriptionRef } from 'effect';
import { Box, Static, Text } from 'ink';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';

import { COLOR_HINT } from '@cli/tui/ui/colors';

import {
  sessionMeta as sessionMetaSignal,
  type SessionMeta,
} from '../state/cliState';
import { sessionView, runLabelOf, runViewOf } from '../state/sessionView';
import {
  conversationRows,
  notices as noticesSignal,
} from '../state/transcript';
import { useSignal } from '../state/useSignal';
import { useMountScope } from '../state/useMountScope';
import { useSubscriptionRef } from '../state/useSubscriptionRef';
import { EntryErrorBoundary } from './EntryErrorBoundary';
import {
  advanceScrollback,
  type ChatProcessFacts,
  type ChatScrollback,
  type StaticScrollbackSource,
  type StaticTranscriptItem,
} from './staticTranscriptRing';
import { TranscriptEntry } from './TranscriptEntry';
import { transcriptColumns } from './transcriptEntryLayout';
import type { SessionView, RunId } from '@texra-ai/worldline/schemas';
import { isWorking, joinFacts, runNoun } from '@texra-ai/worldline/schemas';
import { modelSelectionLabel } from '@texra/shared/model/modelPicker';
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
 *  session's agent and model, or a child's name, parent and model. A child
 *  agent whose model the session view has not applied yet has none: only an
 *  agent identity carries a model (the view's `run.config` rule), so a
 *  process or workflow child paints at once. */
function headerIdentityLine(
  view: SessionView,
  runId: RunId | undefined,
  meta: SessionMeta,
): string | undefined {
  const child = runViewOf(view, runId);
  if (!child?.parentId) {
    const model = meta.model ? modelSelectionLabel(meta.model) : '-';
    return joinFacts([
      `agent: ${meta.chat.label || 'chat'}`,
      `model: ${model}`,
    ]);
  }
  if (child.identity.kind === 'agent' && child.model === null) return undefined;
  const parent = runViewOf(view, child.parentId);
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
  const columns = transcriptColumns(width);
  if (compact) {
    return (
      <Box paddingX={1}>
        <Text wrap="truncate-end">
          <Text bold color={COLOR_HINT}>
            {'{ T } TeXRA'}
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
        width={columns}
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
            {'{ T } TeXRA'}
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

/** The transcript entry an item sits directly below, when that neighbor is
 *  itself an entry. A header above carries no margin for the next entry to
 *  collapse against. */
function entryAbove(
  item: StaticTranscriptItem | undefined,
): TranscriptRow | undefined {
  return item?.kind === 'entry' ? item.entry : undefined;
}

function StaticTranscriptItemContent({
  item,
  previousItem,
  width,
}: {
  readonly item: StaticTranscriptItem;
  readonly previousItem?: StaticTranscriptItem;
  readonly width: number;
}): React.JSX.Element {
  switch (item.kind) {
    case 'header':
      return (
        <EntryErrorBoundary label="session header">
          <SessionHeaderBlock
            compact={item.compact}
            identityLine={item.identityLine}
            processFacts={item.processFacts}
            width={width}
          />
        </EntryErrorBoundary>
      );
    case 'entry':
      return (
        <EntryErrorBoundary label={item.entry.kind}>
          <TranscriptEntry
            entry={item.entry}
            previousEntry={entryAbove(previousItem)}
            width={width}
          />
        </EntryErrorBoundary>
      );
  }
}

export function StaticConversationTranscript({
  maxRows,
  ownerKey,
  scrollback,
  scrollbackRunId,
  width,
}: {
  readonly maxRows?: number;
  readonly ownerKey: string;
  readonly scrollback: ChatScrollback;
  readonly scrollbackRunId: RunId | undefined;
  readonly width: number;
}): React.JSX.Element {
  const normalizedWidth = transcriptColumns(width);
  const view = useSignal(sessionView());
  const allNotices = useSignal(noticesSignal);
  const sessionMeta = useSignal(sessionMetaSignal);
  const source = useMemo((): StaticScrollbackSource => {
    const stream = runViewOf(view, scrollbackRunId);
    const merged = conversationRows(stream, allNotices, scrollbackRunId);
    return {
      entries: merged.rows,
      finalRows: merged.finalRows,
      working: stream != null && isWorking(stream),
      identityLine: headerIdentityLine(view, scrollbackRunId, sessionMeta),
    };
  }, [allNotices, scrollbackRunId, sessionMeta, view]);
  // Advance before committing the render, so a tick never commits stale rows
  // first; the advanced record is stored once the render commits.
  const mount = useMountScope();
  const current = useSubscriptionRef(mount, scrollback.ref);
  const next = advanceScrollback(current, {
    maxRows,
    ownerKey,
    processFacts: scrollback.processFacts,
    source,
    width: normalizedWidth,
  });
  // The origin the terminal shows. A new one is repainted in the same commit
  // that remounts `<Static>`, while the remounted items are still in Ink's
  // tree.
  const paintedOrigin = useRef(next.origin);
  useLayoutEffect(() => {
    if (next !== current) {
      mount.sync(SubscriptionRef.set(scrollback.ref, next));
    }
    if (paintedOrigin.current !== next.origin) {
      paintedOrigin.current = next.origin;
      scrollback.repaint();
    }
  }, [current, mount, next, scrollback]);
  const staticItems = useMemo(() => [...next.items], [next.items]);
  return (
    <Static
      key={`transcript:${next.origin}:${normalizedWidth}`}
      items={staticItems}
    >
      {(item: StaticTranscriptItem, index: number) => (
        // A row is keyed by its own id, not paired with its stream's:
        // `moveLocalTranscriptToRun` re-homes pre-agent local rows onto the
        // real stream keeping their id, and a stream-scoped key would print
        // the moved rows twice.
        <Box
          key={item.kind === 'header' ? 'session-header' : item.entry.id}
          flexDirection="column"
        >
          <StaticTranscriptItemContent
            item={item}
            previousItem={staticItems[index - 1]}
            width={normalizedWidth}
          />
        </Box>
      )}
    </Static>
  );
}
