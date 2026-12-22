// `/tasks`: the TeXRA service's tasks across every project, and one of them
// attached live — its transcript as the service streams it, a composer that
// sends it a follow-up, and its pending requests answered in place. Esc
// detaches; the task keeps running in the service.

import { Box, useInput, useWindowSize } from 'ink';
import { HashMap, Effect } from 'effect';
import { useEffect, useRef, useState } from 'react';

import {
  runViewOf,
  acceptsFollowUp,
  offeredGrant,
  toErrorMessage,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { borderedPanelContentWidth } from '@cli/tui/ui/BorderedPanel';
import { ToneLine, toneLineText } from '@cli/tui/ui/ToneLine';
import { chordTextInput } from '../appInteractionPolicy';
import {
  runDecisionRequest,
  type RunDecision,
} from '@texra/shared/session/surfaceDecision';
import {
  readToolEditPreview,
  type ToolEditPreviewRead,
} from '@texra/controllers/approval/ToolEditApprovalController';
import { projectName } from '@texra/shared/session/hostSnapshot';
import type { ProjectRun } from '@texra-ai/worldline';
import { EMPTY_TASK_LIST, TASK_OPEN_ELSEWHERE } from '@ui/copy/nestedRuns';
import { noteDueLabel } from '@ui/copy/queuedMessages';
import { runStatus, runStatusLabel } from '@ui/copy/runStatus';

import { PromptInput } from '../input/TextInput';
import { ApprovalModal } from '../modals/ApprovalModal';
import {
  ScrollableModalText,
  ScrollKeysTaken,
} from '../modals/ScrollableModalText';
import {
  followAttachedTask,
  type AttachedTaskActions,
  type AttachedTaskLevel,
  type ConnectService,
} from '../state/attachedTask';
import { useTranscriptRows } from '../state/transcript';
import { useTranscriptLines } from '../state/transcriptLines';
import { useChatProcess } from '../chatProcess';
import { useMountScope } from '../state/useMountScope';
import { FormFrame, formFrameChromeRows } from './_shared/FormFrame';
import { AsyncListForm } from './_shared/ListForm';
import { presentedPayload } from '../state/approvalQueue';

interface TasksFormProps {
  readonly connect: ConnectService;
  readonly availableRows: number;
  readonly onClose: () => void;
}

/** Rows the composer takes below the transcript: its margin and its line. */
const COMPOSER_ROWS = 2;
/** Rows a pending request's card gets below the transcript. */
const REQUEST_CARD_ROWS = 10;

export function TasksForm(props: TasksFormProps): React.JSX.Element {
  const [task, setTask] = useState<ProjectRun>();
  const { workspace } = useChatProcess().roots;
  if (task)
    return (
      <AttachedTask
        task={task}
        connect={props.connect}
        availableRows={props.availableRows}
        onClose={props.onClose}
      />
    );
  return (
    <AsyncListForm<readonly ProjectRun[], ProjectRun>
      title="/tasks"
      loadingLabel="Reaching the TeXRA service…"
      load={() =>
        Effect.scoped(
          Effect.flatMap(props.connect(), (client) => client['tasks.list']({})),
        )
      }
      list={(tasks) => ({
        items: {
          values: tasks,
          display: (entry) => ({
            label: `${entry.live ? '* ' : ''}${entry.label}`,
            description: joinFacts([
              runStatusLabel(entry.statusKey),
              noteDueLabel(entry.noteDue),
              entry.workspace === workspace
                ? undefined
                : projectName(entry.workspace),
            ]),
          }),
        },
      })}
      availableRows={props.availableRows}
      description="Every project's tasks, with the folder of those outside this one. * runs in the service."
      emptyMessage={EMPTY_TASK_LIST.line}
      selectMarginTop={1}
      action="attach"
      onSelect={setTask}
      onCancel={props.onClose}
    />
  );
}

interface AttachedTaskProps {
  readonly task: ProjectRun;
  readonly connect: ConnectService;
  readonly availableRows: number;
  readonly onClose: () => void;
}

function AttachedTask(props: AttachedTaskProps): React.JSX.Element {
  const { task } = props;
  const { chat } = useChatProcess();
  const mount = useMountScope();
  const { columns } = useWindowSize();
  const [level, setLevel] = useState<AttachedTaskLevel>({
    run: undefined,
    transcript: undefined,
    runs: HashMap.empty(),
    requests: [],
  });
  /** Why the attachment ended, once it has. */
  const [ended, setEnded] = useState<string>();
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string>();
  const [decided, setDecided] = useState<ReadonlySet<string>>(new Set());
  const [previews, setPreviews] = useState<
    ReadonlyMap<string, ToolEditPreviewRead>
  >(new Map());
  const actions = useRef<AttachedTaskActions>(undefined);

  useEffect(() => {
    const fiber = mount.fork(
      followAttachedTask(
        props.connect,
        task,
        (ready) => {
          actions.current = ready;
        },
        setLevel,
        (reason) => {
          // The last run stays on screen; its requests can no longer be
          // answered here.
          setLevel((previous) => ({ ...previous, requests: [] }));
          setEnded(reason);
        },
      ),
    );
    return () => fiber.interruptUnsafe();
  }, [mount, props.connect, task]);

  /** Run one action on the service, saying so when it fails. The notice
   *  is about the latest attempt: a new one clears it, and an older attempt
   *  that finishes later says nothing. An action belongs to the chat, not
   *  this view: a decision or a stop already sent lands even when the view
   *  closes first. */
  const attempt = useRef(0);
  const act = (
    program: (a: AttachedTaskActions) => Effect.Effect<void, Error>,
    onFailed?: () => void,
  ) => {
    const current = ++attempt.current;
    const say = (notice: string) => {
      if (attempt.current === current) setNotice(notice);
    };
    setNotice(undefined);
    const ready = actions.current;
    if (!ready) {
      say('Still connecting to the TeXRA service.');
      return;
    }
    chat.fork(
      program(ready).pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            onFailed?.();
            say(toErrorMessage(error));
          }),
        ),
      ),
    );
  };

  const pending = level.requests.find(
    (request) => !decided.has(request.requestId),
  );
  // Previews of decided requests go: each holds two whole documents.
  useEffect(() => {
    const open = new Set(level.requests.map((request) => request.requestId));
    setPreviews((held) =>
      [...held.keys()].every((id) => open.has(id))
        ? held
        : new Map([...held].filter(([id]) => open.has(id))),
    );
  }, [level.requests]);
  // An edit's preview is the service's to hand over: fetch it once.
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (pending?.payload.kind !== 'toolEdit') return;
    if (asked.current.has(pending.requestId)) return;
    const { requestId } = pending;
    asked.current.add(requestId);
    act((ready) =>
      readToolEditPreview(ready, pending.runId, requestId).pipe(
        Effect.map((read) =>
          setPreviews((held) => new Map(held).set(requestId, read)),
        ),
      ),
    );
  });

  const presentable = pending && presentedPayload(pending, previews);

  const decide = (decision: RunDecision): void => {
    if (!pending) return;
    const command = runDecisionRequest(pending, decision);
    const { requestId } = pending;
    setDecided((held) => new Set(held).add(requestId));
    act(
      (ready) => ready.request(command),
      // Refused: the request is still open, so it comes back.
      () =>
        setDecided((held) => {
          const next = new Set(held);
          next.delete(requestId);
          return next;
        }),
    );
  };

  const answering = presentable !== undefined;
  // The composer shows only for a run that takes a follow-up (the rule
  // every host reads).
  const composing =
    !answering &&
    !ended &&
    level.run !== undefined &&
    acceptsFollowUp(level.run);
  // The composer takes Esc while it shows; without one, Esc still
  // detaches.
  useInput((_input, key) => {
    if (!composing && !answering && key.escape) props.onClose();
  });

  const runWord = level.run && runStatus(level.run).word;
  const status = ended ? `detached: ${ended}` : (runWord ?? 'connecting…');
  const title = joinFacts([
    task.label,
    status,
    ...(level.run?.controlledElsewhere
      ? ['View only', TASK_OPEN_ELSEWHERE]
      : []),
  ]);
  // While a request is on screen its card owns Esc (reject or skip);
  // detaching waits until it is answered.
  const hints = [
    ...(composing ? [{ key: 'Enter', action: 'send a follow-up' }] : []),
    ...(answering
      ? []
      : [{ key: 'Esc', action: 'detach (task keeps running)' }]),
  ];
  const contentWidth = borderedPanelContentWidth(columns);
  const transcript = useTranscriptRows(level.transcript);
  const lines = useTranscriptLines(transcript, contentWidth);
  // The notice wraps, so it takes the rows its words need at this width.
  const noticeRows = notice
    ? wrappedRowCount(toneLineText('warning', notice), contentWidth)
    : 0;
  // The transcript gets what the frame, the composer, the notice and a
  // request's card leave.
  const budget = Math.max(
    3,
    props.availableRows -
      formFrameChromeRows(title, hints, contentWidth) -
      (composing ? COMPOSER_ROWS : 0) -
      noticeRows -
      (presentable ? REQUEST_CARD_ROWS : 0),
  );
  // A request's card owns the scroll keys, and in a draft of several lines
  // the arrows move the caret.
  const scrollKeysTaken = answering || draft.includes('\n');

  return (
    <Box flexDirection="column">
      <FormFrame
        tone={ended ? 'danger' : undefined}
        title={title}
        hints={[
          ...(lines.length > budget && !scrollKeysTaken
            ? [{ key: 'PgUp/PgDn', action: 'scroll' }]
            : []),
          ...hints,
        ]}
      >
        <ScrollKeysTaken value={scrollKeysTaken}>
          <ScrollableModalText
            marginWhenSpacious={false}
            resetKey={task.runId}
            rows={budget}
            scrollHint="scroll"
            showScrollHints={false}
            text={lines}
            width={contentWidth}
          />
        </ScrollKeysTaken>
        {composing && (
          <PromptInput
            marginTop={1}
            // One row, as the budget counts it: a long draft scrolls.
            width={contentWidth}
            value={draft}
            placeholder="Message this task"
            onChange={setDraft}
            onEscape={props.onClose}
            onSubmit={(text) => {
              const message = text.trim();
              if (!message) return;
              setDraft('');
              act(
                (ready) =>
                  ready
                    .request({
                      kind: 'followUp.send',
                      runId: task.runId,
                      target: {
                        historyId: task.historyId,
                        createdAt: task.createdAt,
                      },
                      text: message,
                    })
                    .pipe(Effect.asVoid),
                // Not sent: the draft comes back to send again, and `act`
                // shows the refusal.
                () => setDraft((held) => held || message),
              );
            }}
          />
        )}
        {notice && <ToneLine tone="warning" text={notice} />}
      </FormFrame>
      {presentable && pending && (
        <ApprovalModal
          // A fresh modal per request: a question's answers or a card's
          // feedback never carry into the next one.
          key={pending.requestId}
          payload={presentable}
          grant={offeredGrant(pending, runViewOf(level, pending.runId))}
          availableRows={REQUEST_CARD_ROWS}
          onDecide={decide}
          onTypedAhead={(input, key) => {
            if (chordTextInput(input, key))
              setDraft((held) => held && held + input);
          }}
        />
      )}
    </Box>
  );
}
