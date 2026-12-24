# Saved runs, resume and approvals

Stop a run and continue it tomorrow, even after a crash.

<RunFigure />

## Save

<!-- prettier-ignore -->
```ts
const session = yield* sessions.open(platform.roots, {
  // Without this, everything stays in memory.
  persistent: true,
});
```

## Continue

```ts
import { Effect, HashMap } from 'effect';
import { isInterrupted } from '@texra-ai/worldline/schemas';

const finishAll = Effect.gen(function* () {
  const { runs } = session.view.current().listing;
  for (const run of HashMap.values(runs)) {
    if (!isInterrupted(run)) continue;
    const resumed = yield* session.resume(run.id);
    const { outcome } = yield* resumed.result;
    console.log(run.title, outcome);
  }
});
```

Finished work is kept. A tool that was running is not run again: the model is told that its result is unknown.

## Try another route

<!-- prettier-ignore -->
```ts
const { runId } = yield* session.request({
  kind: 'run.fork',
  runId: run.runId,
});
yield* session.request({
  kind: 'followUp.send',
  runId,
  text: 'Now try to refute it.',
});
```

The original run does not change.

## Ask before it acts {#approvals-commands-and-resume-in-code}

By default, agents run commands and edit files without asking.

<!-- prettier-ignore -->
```ts
yield* session.attach({
  approve: (request) =>
    Effect.sync(() => {
      // A shell command.
      if (request.payload.kind === 'bash') {
        return { action: 'approve' as const };
      }
      return {
        action: 'reject' as const,
        // The model reads this.
        feedback: 'Describe the edit instead.',
      };
    }),
});

const run = yield* session.start({
  system: 'You are a careful editor.',
  tools: ['read_file', 'edit_file', 'bash'],
  instruction: 'Fix the sign error in section 2.',
  model: 'anthropic/claude-sonnet-5-6',
  approval: 'ask',
});
```

A file edit arrives as `toolEdit`. A call of your own tool that sets `requiresApproval: true`, or of any MCP tool, arrives as `toolCall`, with the tool's name and input in `payload.data`.

A person can also decide from a window, as in TeXRA:

<AppShot name="approve" :beats="1" :height="470" alt="A task waiting for approval to run latexmk, with Approve, Reject and Add a note." />

<!-- prettier-ignore -->
```ts
yield* session.request({
  kind: 'request.decide',
  runId: pending.runId,
  requestId: pending.requestId,
  decision: { action: 'approve' },
});
```

## Stop

<!-- prettier-ignore -->
```ts
yield* session.request({
  kind: 'run.stop',
  runId: run.runId,
  reason: 'user',
});
```

## More

- Complete programs: [approvals](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/04-approvals-and-requests.ts), [resume and fork](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/05-durable-resume-and-fork.ts), [a real crash](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/08-crash-and-resume.ts)
- [Every error](./harness/) and [every request](./harness/schemas#runtimecommand)
- [What survives a crash, exactly](https://github.com/LionSR/TeXRA/blob/main/packages/harness/docs/spec.md)
