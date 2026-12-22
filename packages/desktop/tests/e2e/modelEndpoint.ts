/**
 * A scripted model behind the real wire protocol: a local endpoint that
 * answers the Responses API, and a profile that sends DeepSeek requests to it.
 */
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export interface ResponsesRequest {
  readonly model: string;
  readonly instructions?: string;
  readonly tools?: readonly unknown[];
  readonly input: readonly {
    readonly type?: string;
    readonly output?: unknown;
  }[];
}

/** A request the endpoint refuses, as a provider does: its status, the
 *  `error` of its body, and how many seconds it asks the client to wait. */
export class ProviderFailure {
  readonly status: number;
  readonly error: object;
  readonly retryAfter: number | undefined;
  constructor(status: number, error: object, retryAfter?: number) {
    this.status = status;
    this.error = error;
    this.retryAfter = retryAfter;
  }
}

/** What the endpoint answers with: text, or one call of the `script` tool. */
type Reply = string | { readonly title: string; readonly code: string };
type Answer = Reply | ProviderFailure;

/** The reply stream of the Responses API for one answer. */
function responseStream(
  id: number,
  model: string,
  answer: Reply,
  usage: object | null,
): string {
  const item =
    typeof answer === 'string'
      ? {
          type: 'message',
          id: `msg_${id}`,
          role: 'assistant',
          status: 'completed',
          content: [{ type: 'output_text', text: answer, annotations: [] }],
        }
      : {
          type: 'function_call',
          id: `fc_${id}`,
          call_id: `call_${id}`,
          status: 'completed',
          name: 'script',
          arguments: JSON.stringify(answer),
        };
  const response = {
    id: `resp_${id}`,
    object: 'response',
    model,
    status: 'completed',
    output: [item],
    usage,
  };
  return [
    {
      type: 'response.created',
      response: { ...response, status: 'in_progress', output: [] },
    },
    { type: 'response.output_item.added', output_index: 0, item },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ]
    .map(
      (frame, sequence_number) =>
        `data: ${JSON.stringify({ ...frame, sequence_number })}\n\n`,
    )
    .join('');
}

/** Serve `answer` as a model endpoint on a local port, each reply reporting
 *  `usage` as its tokens. */
export async function serveModel(
  answer: (request: ResponsesRequest) => Answer | Promise<Answer>,
  usage: object | null = null,
): Promise<{ readonly server: Server; readonly url: string }> {
  let served = 0;
  const server = createServer(async (request, reply) => {
    if (request.method !== 'POST') {
      reply.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body: ResponsesRequest = JSON.parse(
      Buffer.concat(chunks).toString('utf8'),
    );
    const answered = await answer(body);
    if (answered instanceof ProviderFailure) {
      const { status, error, retryAfter } = answered;
      reply
        .writeHead(status, {
          'content-type': 'application/json',
          ...(retryAfter !== undefined && { 'retry-after': `${retryAfter}` }),
        })
        .end(JSON.stringify({ error }));
      return;
    }
    const stream = responseStream(++served, body.model, answered, usage);
    reply.writeHead(200, { 'content-type': 'text/event-stream' }).end(stream);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  // cast: a server listening on a TCP port has an address record.
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

/** Send the profile's DeepSeek requests to `url`. Its database exists once a
 *  project is remembered in it. */
export function useModelAt(url: string, dataRoot: string): void {
  const store = new DatabaseSync(
    join(dataRoot, 'v1', 'global-storage', 'texra.db'),
  );
  store
    .prepare(
      "INSERT INTO current_value (family, key, value, at) VALUES ('app-state', 'texra.endpoint.deepseek.openai-responses', ?, 0)",
    )
    .run(JSON.stringify(url));
  store.close();
  // A saved key: the service resumes an agent for its messages with it.
  const secrets = join(dataRoot, 'secrets');
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  writeFileSync(join(secrets, 'apiKey.deepseek'), 'sk-e2e', { mode: 0o600 });
}
