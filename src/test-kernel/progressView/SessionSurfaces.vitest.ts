// Third-party imports
import { Effect, Schema } from 'effect';
import { signal } from '@lit-labs/signals';
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// Local imports
import { emptySessionView } from '@shared/session/sessionView';
import { CHILD, fanOutView, ROOT } from '@test/shared/session/fanOutScenario';
import { type HostSnapshot } from '@texra/shared/session/hostSnapshot';
import {
  PersistedSurfaceSchema,
  runDraft,
} from '@texra/shared/session/surface';
import {
  createWebviewStorage,
  type KeyValueStore,
} from '@ui/progress/PersistedState';
import { createSessionSurfaces } from '@ui/progress/sessionSurfaces';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import type { SessionConnection } from '@ui/progress/sessionTransport';
import { Rejected } from '@texra-ai/worldline/schemas';

const transport = vi.hoisted(() => ({
  connect: vi.fn(),
  runtimeRequest: vi.fn<SessionConnection['runtimeRequest']>(),
  hostRequest: vi.fn<SessionConnection['hostRequest']>(),
}));
vi.mock('@ui/progress/sessionTransport', async (original) => ({
  ...(await original<typeof import('@ui/progress/sessionTransport')>()),
  connectSession: transport.connect,
}));

const KEY = 'paper';
let surfaces: ReturnType<typeof createSessionSurfaces>;
let storage: KeyValueStore;
let webviewState: unknown;
let view: ReturnType<typeof signal<ReturnType<typeof emptySessionView>>>;
let host: ReturnType<typeof signal<HostSnapshot | null>>;
let root: EventTarget;

beforeEach(() => {
  vi.clearAllMocks();
  view = signal(emptySessionView());
  host = signal<HostSnapshot | null>(null);
  // The surface's storage is the renderer's SYNCHRONOUS `KeyValueStore`, so
  // the suite builds it the way a renderer does rather than handing it an
  // Effect-shaped store: returning an Effect where `void` is expected is
  // assignable, which would let a discarded write look correct here.
  webviewState = {
    [`surface:${KEY}`]: Schema.decodeUnknownSync(PersistedSurfaceSchema)({
      selected: ROOT,
      runs: [[ROOT, { draft: 'Saved text', groups: [] }]],
    }),
  };
  storage = createWebviewStorage({
    getState: () => webviewState,
    setState: (state) => {
      webviewState = state;
    },
  });
  transport.connect.mockReturnValue({
    view$: view,
    host$: host,
    shell: { set: () => Effect.void },
    follow: Effect.void,
    run: (effect: Effect.Effect<void>) => {
      void Effect.runPromise(effect);
    },
    disconnect: vi.fn(),
    hostRequest: transport.hostRequest,
    runtimeRequest: transport.runtimeRequest,
  });
  surfaces = createSessionSurfaces({ storage, post: vi.fn() });
  surfaces.sync(KEY);
  // The shell's events reach the surfaces as a root dispatches them.
  root = new EventTarget();
  // cast: listen reads only addEventListener/removeEventListener.
  surfaces.listen(root as HTMLElement, () => KEY);
});

const submit = () => root.dispatchEvent(SessionUiEvents.submit());

afterEach(() => surfaces.dispose());

/** The next request of `kind` waits for the answer the test gives it. */
function response<K extends 'runtimeRequest' | 'hostRequest'>(
  kind: K,
): (answer: ReturnType<SessionConnection[K]>) => void {
  const { promise, resolve } =
    Promise.withResolvers<Effect.Effect<unknown, unknown>>();
  // cast: the answer is this member's own Effect, which TypeScript cannot
  // match to `transport[kind]` through the generic.
  (
    transport[kind] as unknown as { mockReturnValueOnce(value: unknown): void }
  ).mockReturnValueOnce(Effect.flatten(Effect.promise(() => promise)));
  return resolve;
}

describe('session Surface ownership', () => {
  it('starts one task when Send is pressed again before the host admits it', async () => {
    surfaces.act(KEY, { kind: 'select', runId: null });
    surfaces.act(KEY, { kind: 'launch', patch: { instruction: 'Proofread' } });
    const admit = response('hostRequest');
    submit();
    submit();
    expect(transport.hostRequest).toHaveBeenCalledOnce();
    admit(Effect.succeed({ kind: 'done' }));
    await vi.waitFor(() =>
      expect(surfaces.get(KEY)?.surface$.get().sending.size).toBe(0),
    );
  });

  it("approves a program's proposal that has neither an instruction nor a file", async () => {
    const shown = fanOutView();
    const requestId = 'program-request';
    view.set({
      ...shown,
      historyId: 'test-history',
      listing: {
        ...shown.listing,
        requests: [
          {
            requestId,
            runId: CHILD,
            answeredBy: 'person',
            payload: {
              kind: 'proposal',
              data: {
                label: 'own:report',
                system: '',
                tools: [],
                model: 'gpt-5',
                instruction: '',
                inputFiles: [],
                contextFiles: [],
                mediaFiles: [],
                task: true,
              },
            },
          },
        ],
      },
    });
    surfaces.act(KEY, {
      kind: 'editProposal',
      proposal: { runId: CHILD, requestId },
      patch: { instruction: '' },
    });
    const accept = response('runtimeRequest');
    submit();
    expect(transport.runtimeRequest.mock.calls[0]?.[0]).toMatchObject({
      kind: 'request.decide',
      requestId,
      decision: { action: 'approve' },
    });
    accept(Effect.succeed({ kind: 'done' }));
  });

  it('retains the complete draft when the send is rejected and clears only an unchanged accepted draft', async () => {
    view.set({ ...fanOutView(), historyId: 'test-history' });
    surfaces.act(KEY, { kind: 'select', runId: CHILD });
    const session = surfaces.get(KEY);
    assert(session);
    const image = {
      name: 'figure.png',
      reference: '[Image #2]',
      preview: 'data:image/png;base64,AA==',
      path: '/pasted/figure.png',
    };
    surfaces.act(KEY, {
      kind: 'draft',
      runId: CHILD,
      patch: { text: 'Literal [Image #1], see [Image #2]', images: [image] },
    });
    const reject = response('runtimeRequest');
    submit();
    submit();
    expect(transport.runtimeRequest).toHaveBeenCalledOnce();
    expect(transport.runtimeRequest.mock.calls[0]?.[0]).toMatchObject({
      kind: 'followUp.send',
      runId: CHILD,
      text: 'Literal [Image #1], see [Image #2]',
      media: [{ path: image.path, reference: image.reference }],
    });
    surfaces.act(KEY, {
      kind: 'draft',
      runId: CHILD,
      patch: { text: 'New text' },
    });
    reject(Effect.fail(new Rejected({ reason: 'Unavailable' })));
    await vi.waitFor(() =>
      expect(surfaces.get(KEY)?.surface$.get().requestError).toEqual(
        new Rejected({ reason: 'Unavailable' }),
      ),
    );
    expect(runDraft(session.surface$.get(), CHILD)).toEqual({
      text: 'New text',
      images: [image],
    });

    const acceptEdited = response('runtimeRequest');
    submit();
    surfaces.act(KEY, {
      kind: 'draft',
      runId: CHILD,
      patch: { text: 'Later text' },
    });
    acceptEdited(Effect.succeed({ kind: 'done' }));
    await vi.waitFor(() =>
      expect(runDraft(session.surface$.get(), CHILD)).toEqual({
        text: 'Later text',
        images: [image],
      }),
    );

    const accept = response('runtimeRequest');
    submit();
    accept(Effect.succeed({ kind: 'done' }));
    await vi.waitFor(() =>
      expect(runDraft(session.surface$.get(), CHILD)).toEqual({
        text: '',
        images: [],
      }),
    );
  });
});
