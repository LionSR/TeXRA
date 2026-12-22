# Live views

Show what every agent is doing, live, in a browser, an editor or a terminal.

<AppShot name="society" :beats="5" :width="1240" :height="690" alt="One task in TeXRA, with groups of agents that started agents of their own." />

TeXRA's own window is built this way.

## List the agents

<!-- prettier-ignore -->
```ts
import { Effect, Stream } from 'effect';
import {
  childRuns,
  runStatusKey,
  topRuns,
} from '@texra-ai/worldline/schemas';

const showAgents = Stream.runForEach(session.view.listings, (listing) =>
  Effect.sync(() => {
    console.clear();
    for (const task of topRuns(listing)) {
      console.log(task.title, runStatusKey(task), `$${task.treeUsage.cost}`);
      for (const agent of childRuns(listing, task)) {
        console.log('  ', agent.title, runStatusKey(agent));
      }
    }
  }),
);

// Keep it running beside the agents.
yield* Effect.forkScoped(showAgents);
```

You get the whole list, and again each time it changes.

## Show a conversation

<!-- prettier-ignore -->
```ts
import { Effect, Stream } from 'effect';
import { transcriptOf } from '@texra-ai/worldline/schemas';
import { rowHeadline } from '@texra-ai/worldline/transcript';

yield* session.view.subscribe([runId]);

const showConversation = Stream.runForEach(session.view.changes, (view) =>
  Effect.sync(() => {
    for (const row of transcriptOf(view, runId)?.rows ?? []) {
      console.log(row.kind, rowHeadline(row));
    }
  }),
);
```

## Show it in a browser

Send [`session.view.watch`](./harness/#session) over your own connection, and open the same view on the other side:

<!-- prettier-ignore -->
```ts
import { openSessionView } from '@texra-ai/worldline/transcript';

const view = yield* openSessionView((subscription) =>
  // Your WebSocket, IPC channel or HTTP stream.
  watchOverSocket(subscription),
);
```

After a lost connection, it continues where it was.

## More

- A complete program: [views and transcripts](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/06-views-and-transcript.ts)
- [Every kind of row](./harness/transcript#transcriptrow) in a conversation
- [Everything a run shows](./harness/schemas#runview), and [past runs](./harness/#session)
