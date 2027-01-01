# Saved runs, resume and questions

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

## Ask a person {#ask-a-person}

Agents run commands, edit files and call your tools without asking. A run waits for a person only when a tool [asks a question](./plugins-and-codemode#writing-custom-tools-definetool) (`askUser`). Attach a handler to answer:

<!-- prettier-ignore -->
```ts
yield* session.attach({
  answer: ({ questions }) =>
    Effect.succeed({
      action: 'submit' as const,
      // Each question with its answer. To decline, use
      // `{ action: 'skip', feedback }`: the model reads the feedback.
      answers: { [questions[0].question]: 'Publish' },
    }),
});
```

With no handler and no window, every question is denied, and the model reads why.

A person can also answer from a window, as in TeXRA:

<!-- prettier-ignore -->
```ts
yield* session.request({
  kind: 'request.decide',
  runId: pending.runId,
  requestId: pending.requestId,
  decision: {
    action: 'submit',
    answers: { 'Publish to arXiv?': 'Publish' },
  },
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

- Complete programs: [questions](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/04-questions-and-requests.ts), [resume and fork](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/05-durable-resume-and-fork.ts), [a real crash](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/08-crash-and-resume.ts)
- [Every error](./harness/) and [every request](./harness/schemas#runtimecommand)
- [What survives a crash, exactly](https://github.com/LionSR/TeXRA/blob/main/packages/harness/docs/spec.md)
