import { layer } from '@effect/vitest';
import { Effect } from 'effect';
import { HttpClient, HttpClientResponse } from 'effect/http';
import { expect } from 'vitest';

import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { SessionGraph } from '@test/support/testKernel';
import { WebSearchTool } from '@builtins/web/WebSearchTool';

/** The tool's text for a search the service answers with `reply`. */
const searched = (reply: object) =>
  callTool(WebSearchTool, { query: 'mercury' }).pipe(
    Effect.provideService(
      HttpClient.HttpClient,
      HttpClient.make((request) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(request, Response.json(reply)),
        ),
      ),
    ),
    Effect.provide(nativeToolTestLayer()),
    Effect.map((result) => JSON.stringify(result)),
  );

layer(SessionGraph.hosted)('WebSearchTool', (it) => {
  it.effect('reads the replies the service sends', () =>
    Effect.gen(function* () {
      // Most replies have no infobox and say so with an empty string.
      const topic = yield* searched({
        Answer: '',
        AbstractText: 'A planet.',
        AbstractURL: 'https://example.org/planet',
        RelatedTopics: [],
        Infobox: '',
      });
      expect(topic).toContain('A planet. (https://example.org/planet)');

      // An infobox mixes facts with links to other records.
      const fact = yield* searched({
        Answer: 'Mercury (Hg), atomic number 80',
        RelatedTopics: [],
        Infobox: {
          content: [
            { label: 'Symbol', value: 'Hg' },
            { label: 'Instance of', value: { id: 'Q11344' } },
          ],
        },
      });
      expect(fact).toContain('atomic number 80');
      expect(fact).toContain('Key facts: Symbol: Hg');
    }),
  );
});
