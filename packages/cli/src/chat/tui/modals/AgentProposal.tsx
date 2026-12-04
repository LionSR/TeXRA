import { Box, Text, useWindowSize } from 'ink';

import {
  getProposalFileGroups,
  type AgentProposalRequest,
  type ApprovalBypassKind,
  FACT_SEPARATOR,
} from '@texra-ai/worldline/schemas';
import { COLOR_ACCENT, COLOR_WARNING } from '@cli/tui/ui/colors';
import { confirmCardContentWidth } from '@cli/tui/ui/theme';
import { wrappedRowCount } from '@cli/tui/ansiWrap';
import {
  agentProposalLabel,
  formatAgentProposalFileGroup,
} from '@cli/runtime/approval/approvalSummaries';
import { modelSelectionLabel } from '@texra/shared/model/modelPicker';
import type { SurfaceDecision } from '@texra/shared/session/surfaceDecision';
import {
  CHILD_AGENT_COPY,
  DELEGATION_APPROVAL_COPY,
} from '@ui/copy/delegationApproval';
import {
  SCRIPT_REQUEST_COPY,
  scriptRequestCallLine,
  scriptRequestFirstAgentLine,
} from '@ui/copy/scriptRequest';
import { REQUEST_ASK, WORKING_DIRECTORY_LABEL } from '@ui/copy/requestCards';

import { ConfirmCard } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';

interface AgentProposalProps {
  readonly availableRows: number;
  readonly payload: AgentProposalRequest;
  /** The run grant the request offers (`offeredGrant`). */
  readonly grant: ApprovalBypassKind | null;
  readonly onDecide: (decision: SurfaceDecision) => void;
}

const FILE_LIMIT = 5;
/** The blank row above the metadata block. */
const METADATA_MARGIN_ROWS = 1;
const AGENT_PROPOSAL_HIDDEN_NOUN = 'prompt row';

interface MetadataSegment {
  readonly text: string;
  readonly bold?: boolean;
}

/**
 * One line of the proposal card's metadata block. Segments (rather than a
 * single bold prefix) let a line carry more than one bold span — e.g. the
 * `Model: X · Kind: Y` line's two mid-line labels. `tone` maps to the
 * shared color/dim vocabulary; `marginTop` reproduces a blank spacer row
 * (not text) above the line, matching the plain-approval branch's file-group
 * Box marginTop.
 *
 * This is the single enumeration of the proposal card's content: both the
 * rendered JSX and the row-budget count (agentProposalMetadataRows) derive
 * from it, so a content change can no longer update one and silently
 * mis-budget the other.
 */
interface MetadataLine {
  readonly segments: readonly MetadataSegment[];
  readonly tone?: 'warning' | 'dim';
  readonly marginTop?: boolean;
}

function fileGroupLine(group: {
  readonly label: string;
  readonly files: readonly string[];
}): MetadataLine {
  const text = formatAgentProposalFileGroup(
    group.label,
    group.files,
    FILE_LIMIT,
  );
  const prefix = `${group.label}: `;
  return {
    segments: [
      { text: prefix, bold: true },
      { text: text.slice(prefix.length) },
    ],
  };
}

function fileGroupLines(
  fileGroups: ReturnType<typeof getProposalFileGroups>,
): MetadataLine[] {
  if (fileGroups.length === 0) {
    return [];
  }
  const lines = fileGroups.map((group) => fileGroupLine(group));
  const [first, ...rest] = lines;
  return [{ ...first, marginTop: true }, ...rest];
}

function agentProposalMetadataLines({
  fileGroups,
  payload,
}: {
  readonly fileGroups: ReturnType<typeof getProposalFileGroups>;
  readonly payload: AgentProposalRequest;
}): MetadataLine[] {
  // A script's request for its `agent` calls: what approving allows, the
  // first agent, and the calls it issued first; its code is the scrolling
  // text below, under its line count.
  // A chat child: its name and tools, and the first sentence of its system
  // text; a program's child has none.
  const defined: MetadataLine[] =
    payload.system === ''
      ? []
      : [
          {
            segments: [
              { text: CHILD_AGENT_COPY.heading(payload.label, payload.tools) },
            ],
          },
          { segments: [{ text: CHILD_AGENT_COPY.summary(payload.system) }] },
        ];
  if (payload.script) {
    const { calls } = payload.script;
    return [
      ...defined,
      { segments: [{ text: SCRIPT_REQUEST_COPY.grant }], tone: 'warning' },
      {
        segments: [
          {
            text: scriptRequestFirstAgentLine(
              payload.label,
              modelSelectionLabel(payload.model),
              payload.instruction,
            ),
          },
        ],
      },
      ...(calls.length > 0
        ? [
            {
              segments: [{ text: `${SCRIPT_REQUEST_COPY.callsHeading}:` }],
              tone: 'dim' as const,
            },
            ...calls.map((call) => ({
              segments: [{ text: `  ${scriptRequestCallLine(call)}` }],
              tone: 'dim' as const,
            })),
          ]
        : []),
      {
        segments: [{ text: `${SCRIPT_REQUEST_COPY.code(payload.script)}:` }],
        tone: 'dim',
      },
    ];
  }
  const lines: MetadataLine[] = [
    {
      segments: [
        { text: 'Model: ', bold: true },
        { text: modelSelectionLabel(payload.model) },
        { text: FACT_SEPARATOR },
        { text: 'Kind: ', bold: true },
        { text: agentProposalLabel(payload) },
      ],
    },
    ...defined,
  ];
  if (payload.workingDirectory) {
    lines.push({
      segments: [
        { text: `${WORKING_DIRECTORY_LABEL}: `, bold: true },
        { text: payload.workingDirectory },
      ],
    });
  }
  lines.push(...fileGroupLines(fileGroups));
  lines.push({
    segments: [{ text: DELEGATION_APPROVAL_COPY.cliExplanation }],
    tone: 'dim',
  });
  return lines;
}

function metadataLinesRows(
  lines: readonly MetadataLine[],
  width: number,
): number {
  return (
    METADATA_MARGIN_ROWS +
    lines.reduce(
      (rows, line) =>
        rows +
        (line.marginTop ? 1 : 0) +
        wrappedRowCount(
          line.segments.map((segment) => segment.text).join(''),
          width,
        ),
      0,
    )
  );
}

function MetadataLineRow(props: {
  readonly line: MetadataLine;
}): React.JSX.Element {
  const { line } = props;
  const text = (
    <Text
      color={line.tone === 'warning' ? COLOR_WARNING : undefined}
      dimColor={line.tone === 'dim'}
    >
      {line.segments.map((segment, index) =>
        segment.bold ? (
          <Text key={index} bold>
            {segment.text}
          </Text>
        ) : (
          segment.text
        ),
      )}
    </Text>
  );
  return line.marginTop ? <Box marginTop={1}>{text}</Box> : text;
}

/** The text a proposal scrolls: a script's code or the agent's task, after
 *  a chat child's system text. */
function proposalText(payload: AgentProposalRequest): string {
  const { script, system } = payload;
  const body = script ? script.source : payload.instruction;
  if (system === '') return body;
  const label = script
    ? SCRIPT_REQUEST_COPY.code(script)
    : CHILD_AGENT_COPY.instructionLabel;
  return `${CHILD_AGENT_COPY.promptLabel}:\n${system}\n\n${label}:\n${body}`;
}

export function AgentProposal(props: AgentProposalProps): React.JSX.Element {
  const { columns } = useWindowSize();
  const fileGroups = getProposalFileGroups(props.payload);
  const { script, task, label: agent } = props.payload;
  const title = script
    ? SCRIPT_REQUEST_COPY.title(script)
    : `${REQUEST_ASK.proposal(task)} ${agent}`;
  const instructionWidth = confirmCardContentWidth(columns);
  const metadataLines = agentProposalMetadataLines({
    fileGroups,
    payload: props.payload,
  });
  const metadataRows = metadataLinesRows(metadataLines, instructionWidth);

  return (
    <ConfirmCard
      availableRows={props.availableRows}
      color={COLOR_ACCENT}
      title={title}
      kind="proposal"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows) => (
        <>
          <Box marginTop={METADATA_MARGIN_ROWS} flexDirection="column">
            {metadataLines.map((line, index) => (
              <MetadataLineRow key={index} line={line} />
            ))}
          </Box>
          <ScrollableModalText
            hiddenNoun={script ? 'code row' : AGENT_PROPOSAL_HIDDEN_NOUN}
            rows={bodyRows - metadataRows}
            scrollHint={script ? 'scroll code' : 'scroll prompt'}
            text={proposalText(props.payload)}
            width={instructionWidth}
          />
        </>
      )}
    </ConfirmCard>
  );
}
