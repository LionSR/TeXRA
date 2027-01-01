/**
 * A scripted model behind the real wire protocol: a local endpoint that
 * answers the Responses API, and a profile that sends DeepSeek requests to it.
 */
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';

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
/** Or text in the parts it is written in. */
type Answer = Reply | AsyncIterable<string> | ProviderFailure;

/** The events of the Responses API's reply stream for one answer: those before
 *  its text as that is written, and the rest. */
function responseStream(
  id: number,
  model: string,
  answer: Reply,
  usage: object | null,
): readonly [opening: readonly object[], rest: readonly object[]] {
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
  const opening = [
    {
      type: 'response.created',
      response: { ...response, status: 'in_progress', output: [] },
    },
    { type: 'response.output_item.added', output_index: 0, item },
  ];
  const rest = [
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response },
  ];
  return [opening, rest];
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
    reply.writeHead(200, { 'content-type': 'text/event-stream' });
    const id = ++served;
    const stream = (whole: Reply) =>
      responseStream(id, body.model, whole, usage);
    let sequence_number = 0;
    const write = (...events: readonly object[]) => {
      for (const event of events) {
        const data = JSON.stringify({
          ...event,
          sequence_number: sequence_number++,
        });
        reply.write(`data: ${data}\n\n`);
      }
    };
    if (typeof answered !== 'object' || !(Symbol.asyncIterator in answered)) {
      write(...stream(answered).flat());
      reply.end();
      return;
    }
    write(...stream('')[0]);
    let text = '';
    for await (const delta of answered) {
      text += delta;
      write({
        type: 'response.output_text.delta',
        item_id: `msg_${id}`,
        output_index: 0,
        content_index: 0,
        delta,
      });
    }
    write(...stream(text)[1]);
    reply.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  // cast: a server listening on a TCP port has an address record.
  const { port } = server.address() as AddressInfo;
  return { server, url: `http://127.0.0.1:${port}` };
}

/** Send the profile's DeepSeek requests to `url`: the endpoint a person sets,
 *  in their own config file. */
export function useModelAt(url: string, dataRoot: string): void {
  const global = join(dataRoot, 'v1', 'global-storage');
  mkdirSync(global, { recursive: true });
  writeFileSync(
    join(global, 'config.json'),
    JSON.stringify({ 'texra.endpoint.deepseek.openai-responses': url }),
  );
  // A saved key: the service resumes an agent for its messages with it.
  const secrets = join(dataRoot, 'secrets');
  mkdirSync(secrets, { recursive: true, mode: 0o700 });
  writeFileSync(join(secrets, 'apiKey.deepseek'), 'sk-e2e', { mode: 0o600 });
}
