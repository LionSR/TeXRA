import { Box, Text } from 'ink';

import {
  getProposalFileGroups,
  proposalOptionFlags,
  type AgentProposalRequest,
  modelSelectionLabel,
} from '@texra-ai/worldline/schemas';
import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { formatAgentProposalFileGroup } from '@cli/runtime/approval/approvalSummaries';
import {
  CHILD_AGENT_COPY,
  DELEGATION_APPROVAL_COPY,
} from '@ui/copy/delegationApproval';
import {
  SCRIPT_REQUEST_COPY,
  scriptRequestCallLine,
  scriptRequestFirstAgentLine,
} from '@ui/copy/scriptRequest';
import {
  PROGRAM_OPTIONS_LABEL,
  proposalAsk,
  WORKING_DIRECTORY_LABEL,
} from '@ui/copy/requestCards';

import { ConfirmCard, type RequestCardProps } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';

const FILE_LIMIT = 5;
/** The blank row above the metadata block and above its file groups; a
 *  compact card draws neither. */
const METADATA_MARGIN_ROWS = 1;
const AGENT_PROPOSAL_HIDDEN_NOUN = 'prompt row';

interface MetadataSegment {
  readonly text: string;
  readonly bold?: boolean;
}

/**
 * One line of the proposal card's metadata block. Segments (rather than a
 * single bold prefix) let a line carry a bold label and its plain value
 * (`Working directory: paper/`). `dim` marks a line as secondary;
 * `marginTop` puts a blank spacer row (not text) above the line on a
 * spacious card.
 *
 * This is the single enumeration of the proposal card's content: both the
 * rendered JSX and the row-budget count (agentProposalMetadataRows) derive
 * from it, so a content change cannot update one and silently
 * mis-budget the other.
 */
interface MetadataLine {
  readonly segments: readonly MetadataSegment[];
  readonly dim?: boolean;
  readonly marginTop?: boolean;
}

const metadataText = (line: MetadataLine): string =>
  line.segments.map((segment) => segment.text).join('');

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
  // A script's request for its `subagent` calls: what approving allows, the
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
      { segments: [{ text: SCRIPT_REQUEST_COPY.grant }] },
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
              dim: true,
            },
            ...calls.map((call) => ({
              segments: [{ text: `  ${scriptRequestCallLine(call)}` }],
              dim: true,
            })),
          ]
        : []),
      {
        segments: [{ text: `${SCRIPT_REQUEST_COPY.code(payload.script)}:` }],
        dim: true,
      },
    ];
  }
  const lines: MetadataLine[] = [...defined];
  if (payload.workingDirectory) {
    lines.push({
      segments: [
        { text: `${WORKING_DIRECTORY_LABEL}: `, bold: true },
        { text: payload.workingDirectory },
      ],
    });
  }
  const flags = proposalOptionFlags(payload);
  if (flags.length > 0) {
    lines.push({
      segments: [
        { text: `${PROGRAM_OPTIONS_LABEL}: `, bold: true },
        { text: flags.join(', ') },
      ],
    });
  }
  lines.push(...fileGroupLines(fileGroups));
  lines.push({
    segments: [{ text: DELEGATION_APPROVAL_COPY.cliExplanation }],
    dim: true,
  });
  return lines;
}

function metadataLinesRows(
  lines: readonly MetadataLine[],
  width: number,
  compact: boolean,
): number {
  const margin = compact ? 0 : METADATA_MARGIN_ROWS;
  return (
    margin +
    lines.reduce(
      (rows, line) =>
        rows +
        (line.marginTop ? margin : 0) +
        wrappedRowCount(metadataText(line), width),
      0,
    )
  );
}

function MetadataLineRow(props: {
  readonly compact: boolean;
  readonly line: MetadataLine;
}): React.JSX.Element {
  const { compact, line } = props;
  const text = (
    <Text dimColor={line.dim}>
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
  return line.marginTop && !compact ? (
    <Box marginTop={METADATA_MARGIN_ROWS}>{text}</Box>
  ) : (
    text
  );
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

export function AgentProposal(
  props: RequestCardProps<AgentProposalRequest>,
): React.JSX.Element {
  const fileGroups = getProposalFileGroups(props.payload);
  const { script } = props.payload;
  const text = proposalText(props.payload);
  const metadataLines = agentProposalMetadataLines({
    fileGroups,
    payload: props.payload,
  });

  return (
    <ConfirmCard
      availableRows={props.availableRows}
      title={proposalAsk(props.payload)}
      kind="proposal"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth, compact) => {
        // Whole lines stay above the text while it keeps a row of its own;
        // the rest scroll with it, so a short card hides nothing for good.
        let kept = 0;
        while (
          kept < metadataLines.length &&
          metadataLinesRows(
            metadataLines.slice(0, kept + 1),
            bodyWidth,
            compact,
          ) < bodyRows
        )
          kept += 1;
        const shown = metadataLines.slice(0, kept);
        const scrolled = metadataLines.slice(kept).map(metadataText);
        return (
          <>
            <Box
              marginTop={compact ? 0 : METADATA_MARGIN_ROWS}
              flexDirection="column"
            >
              {shown.map((line, index) => (
                <MetadataLineRow key={index} compact={compact} line={line} />
              ))}
            </Box>
            <ScrollableModalText
              hiddenNoun={script ? 'code row' : AGENT_PROPOSAL_HIDDEN_NOUN}
              marginWhenSpacious={!compact}
              rows={bodyRows - metadataLinesRows(shown, bodyWidth, compact)}
              scrollHint={script ? 'scroll code' : 'scroll prompt'}
              showScrollHints={!compact}
              resetKey={text}
              text={[...scrolled, text].join('\n')}
              width={bodyWidth}
            />
          </>
        );
      }}
    </ConfirmCard>
  );
}
