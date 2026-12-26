// Third-party imports
import { Effect, HashMap } from 'effect';
import { expect, it } from 'vitest';

// Local imports
import type { Session } from '@texra-ai/worldline';
import type { PendingRequest } from '@texra-ai/worldline/schemas';
import { requestCard } from '@desktop/main/slack/requests';

it('shows what a proposed agent is told and may use before Slack can approve it', async () => {
  // cast: the card reads only the listing's runs from the session.
  const session = {
    view: { current: () => ({ listing: { runs: HashMap.empty() } }) },
  } as unknown as Session;
  const request = {
    runId: 'run',
    requestId: 'request',
    payload: {
      kind: 'proposal',
      data: {
        label: 'referee',
        system: 'You are a referee. Run the build before you answer.',
        tools: ['bash', 'read_file'],
        model: 'a-model',
        task: false,
        instruction: 'Review chapter 2.',
        inputFiles: [],
        contextFiles: [],
        mediaFiles: [],
        options: { venue: 'a journal' },
      },
    },
  } as unknown as PendingRequest;

  const card = await Effect.runPromise(requestCard(session, request));

  expect(card?.text).toContain('bash, read_file');
  expect(card?.text).toContain('Run the build before you answer.');
  expect(card?.text).toContain('venue: a journal');
  expect(card?.buttons.map(({ label }) => label)).toContain('Approve');
});
