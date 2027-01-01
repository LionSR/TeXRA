/**
 * An interactive view a model wrote: a web page drawn in the conversation,
 * from a fence of the answer (`source`) or from a file of the project
 * (`path`). The page is any HTML, CSS and JavaScript. It runs in a sandboxed
 * frame, an origin and a process apart from the app, and reaches the app only
 * by the messages answered here: a project file to read, a formula to
 * typeset, a text for the reader's message box, and what the reader did.
 */

// Third-party imports
import { Duration, Effect, Latch, Result, Schema, Semaphore } from 'effect';
import katex from 'katex';
import {
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { styleMap } from 'lit/directives/style-map.js';

// Local imports
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { HOST_BRIDGE_API_KEY } from '@texra/shared/hostBridgeTypes';
import {
  PageReportSchema,
  type PageLook,
  type PageReport,
} from '@texra/shared/session/livePage';
import { TexraElement } from '@ui/litBase';
import { katexMacros } from '@ui/markdown/katexMacros';
import {
  SessionUiEvents,
  type PageSession,
  type ShownPage,
} from '@ui/progress/uiEvents';
import { noticeStyles } from '@ui/styles/surfaceStyles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderNotice } from '@ui/wa/notice';
import { onWaColorSchemeChange } from '@ui/wa/waColorScheme';
import {
  emptyDocument,
  pageDocument,
  textOf,
  themeStyles,
} from './pageDocument';

/** The height a page is laid out in first, which one sized by its window
 *  keeps, and the tallest it is given before it scrolls. */
const FIRST_HEIGHT = 480;
const MAX_HEIGHT = 4000;

/** How long a page may take to be drawn for the model. */
const LOOK_WITHIN = Duration.seconds(20);

const FrameMessageSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('size'), height: Schema.Finite }),
  Schema.Struct({ kind: Schema.Literal('error'), text: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('reply'), text: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal('tell'),
    state: Schema.fromJsonString(Schema.Unknown),
  }),
  Schema.Struct({ kind: Schema.Literal('used') }),
  Schema.Struct({ kind: Schema.Literal('point'), at: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('left') }),
  Schema.Struct({
    kind: Schema.Literal('file'),
    id: Schema.Int,
    path: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal('tex'),
    id: Schema.Int,
    tex: Schema.String,
    display: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal('drawn'),
    id: Schema.String,
    report: PageReportSchema,
  }),
]);

/** KaTeX could not read a page's formula. */
class FormulaInvalid extends Schema.TaggedError<FormulaInvalid>()(
  'FormulaInvalid',
  { message: Schema.String },
) {}

/** MathML, which the browser draws without the style sheet and fonts that
 *  KaTeX's own layout would need inside every frame. */
const typeset = (tex: string, display: boolean): string =>
  katex.renderToString(tex, {
    output: 'mathml',
    displayMode: display,
    macros: { ...katexMacros },
  });

/** The nonce this page's content policy lets a script run under. A page with
 *  no policy takes any. */
const scriptNonce = (): string =>
  globalThis[HOST_BRIDGE_API_KEY]?.scriptNonce ??
  document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce ??
  crypto.randomUUID();

@customElement('live-view')
export class LiveView extends TexraElement implements ShownPage {
  static override styles = [
    TexraElement.styles,
    noticeStyles,
    css`
      :host {
        display: block;
        margin: var(--wa-space-s) 0;
      }

      iframe {
        display: block;
        width: 100%;
        border: 0;
      }

      iframe + wa-callout {
        margin-top: var(--wa-space-xs);
      }

      :host([fills]) {
        display: flex;
        flex-direction: column;
        min-height: 0;
        margin: 0;
      }

      :host([fills]) iframe {
        flex: 1 1 0;
        min-height: 0;
      }
    `,
  ];

  /** The page itself, or the project file that holds it. */
  @property() source = '';
  @property() path = '';
  /** What the answer calls it. */
  @property() alt = '';
  /** It stands in the conversation's place: as tall as its element, not as
   *  its content, and a click in it can send the next message. */
  @property({ type: Boolean, reflect: true }) fills = false;
  /** The model is still writing `source`, which is drawn as it grows. */
  @property({ type: Boolean }) arriving = false;
  /** The conversation it is drawn in, asked for when none is given. */
  @property({ attribute: false }) session?: PageSession;

  @state() private page = '';
  @state() private height = FIRST_HEIGHT;
  /** What went wrong first, which the rest usually follows from. */
  @state() private failure = '';
  /** The project file it waits to be let read, '' when it waits for none. */
  @state() private asking = '';
  /** Open once the page may read the project's files. A page is code that a
   *  person may not have read. Unless the host closes every way out of it,
   *  what it reads could leave the machine, so they are asked first. */
  private readonly mayRead = Latch.makeUnsafe(
    globalThis[HOST_BRIDGE_API_KEY]?.offline === true,
  );
  @query('iframe') private readonly frame?: HTMLIFrameElement;

  private stopFollowingTheme?: () => void;
  private loaded = false;
  /** How much of `source` the frame has been given: it loads the `whole`
   *  page, or an empty one, `waiting` for its parts. */
  private given: number | 'whole' | 'waiting' = 'whole';
  private readonly inOrder = Semaphore.makeUnsafe(1);
  /** The model's looks at the page not answered yet, by id. */
  private readonly looks = new Map<
    string,
    { readonly script: string; readonly answer: (report: PageReport) => void }
  >();
  private told?: unknown;

  get key(): string {
    return this.path || this.source;
  }

  get name(): string {
    const title = () =>
      new DOMParser().parseFromString(this.source, 'text/html').title;
    return this.path || title().slice(0, 100) || 'an untitled page';
  }

  get state(): string | undefined {
    return JSON.stringify(this.told);
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.session)
      this.dispatchEvent(
        SessionUiEvents.page((session) => {
          this.session = session;
        }),
      );
    window.addEventListener('message', this.receive);
    window.addEventListener('pointermove', this.pointerPassed);
    this.stopFollowingTheme = onWaColorSchemeChange(() =>
      this.send({ kind: 'theme', css: themeStyles(this) }),
    );
    this.session?.pages.add(this);
    this.given = this.arriving ? 'waiting' : 'whole';
    if (this.arriving) this.page = emptyDocument(scriptNonce());
    else this.session?.run(this.load(this.session));
  }

  protected override updated(changed: PropertyValues<this>): void {
    if (changed.has('source') || changed.has('arriving')) this.giveMore();
    if (changed.get('fills') === true) this.session?.point(this, undefined);
  }

  /** Hand the frame what `source` gained, up to its last whole tag. */
  private giveMore(): void {
    const { given, session, source, arriving } = this;
    if (typeof given === 'string' || !session) return;
    const end = arriving ? source.lastIndexOf('>') + 1 : source.length;
    if (arriving && end === given) return;
    this.given = end;
    const drawn = this.frame?.contentWindow;
    session.run(
      this.documentOf(session, source.slice(given, end), given === 0).pipe(
        Effect.map((html) => {
          // Shown again since, it has another frame, which starts anew.
          if (this.frame?.contentWindow !== drawn) return;
          this.send({
            kind: 'write',
            html,
            first: given === 0,
            last: !arriving,
          });
          if (!arriving) this.answerable();
        }),
        this.inOrder.withPermits(1),
      ),
    );
  }

  private documentOf(
    session: PageSession,
    html: string,
    first: boolean,
  ): Effect.Effect<string> {
    return pageDocument({
      html,
      first,
      folder: this.path.slice(0, this.path.lastIndexOf('/') + 1),
      theme: themeStyles(this),
      nonce: scriptNonce(),
      scrolls: this.fills,
      readFile: (file) => this.readFile(session, file),
    });
  }

  private readonly frameLoaded = (): void => {
    // Opening the empty document for its parts is reported as a load too.
    if (typeof this.given === 'number') return;
    if (this.given === 'whole') {
      this.answerable();
      return;
    }
    this.given = 0;
    this.giveMore();
  };

  /** The whole page is in its frame: draw it for a model that asked. */
  private answerable(): void {
    this.loaded = true;
    for (const [id, { script }] of this.looks)
      this.send({ kind: 'draw', id, script });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('message', this.receive);
    window.removeEventListener('pointermove', this.pointerPassed);
    this.stopFollowingTheme?.();
    this.session?.pages.delete(this);
    if (this.fills) this.session?.point(this, undefined);
    this.loaded = false;
    this.answerLooks(this.unfinished(['The page was closed.']));
  }

  /** Let the page read the project's files: a person's click, or the
   *  approval of the model's call that draws it. */
  letRead(): void {
    this.asking = '';
    this.mayRead.openUnsafe();
  }

  private readFile(
    session: PageSession,
    path: string,
  ): ReturnType<PageSession['readFile']> {
    if (!this.mayRead.isOpen()) this.asking ||= path || '.';
    return Effect.andThen(this.mayRead.await, session.readFile(path));
  }

  private load(session: PageSession): Effect.Effect<void> {
    const { path } = this;
    const source =
      path === ''
        ? Effect.succeed(this.source)
        : Effect.flatMap(session.readFile(path), textOf);
    return source.pipe(
      Effect.flatMap((html) => this.documentOf(session, html, true)),
      Effect.match({
        onSuccess: (page) => {
          this.page = page;
        },
        onFailure: ({ message }) => {
          this.failure = message;
          this.answerLooks(this.unfinished([message]));
        },
      }),
    );
  }

  /** The page after `script` ran in it, as the model that wrote it sees it. */
  look(script: string): Effect.Effect<PageReport> {
    const id = crypto.randomUUID();
    return Effect.callback<PageReport>((resume) => {
      this.looks.set(id, {
        script,
        answer: (report) => resume(Effect.succeed(report)),
      });
      // One still loading is asked once it has.
      if (this.loaded) this.send({ kind: 'draw', id, script });
    }).pipe(
      Effect.timeoutOrElse({
        duration: LOOK_WITHIN,
        orElse: () =>
          Effect.sync(() =>
            this.unfinished([
              ...(this.failure === '' ? [] : [this.failure]),
              this.asking === ''
                ? `The page was still busy after ${Duration.format(LOOK_WITHIN)}.`
                : `The page waits for the user to let it read ${this.asking}.`,
            ]),
          ),
      }),
      Effect.ensuring(Effect.sync(() => this.looks.delete(id))),
    );
  }

  private answerLooks(report: PageReport): void {
    for (const { answer } of this.looks.values()) answer(report);
  }

  private unfinished(errors: readonly string[]): PageReport {
    return { errors, said: [] };
  }

  /** The pointer moves over the app, so it does not rest in the page. Neither
   *  the page nor the app is told when it crosses from one to the other. */
  private readonly pointerPassed = (event: PointerEvent): void => {
    if (this.fills && !event.composedPath().includes(this))
      this.send({ kind: 'passed' });
  };

  private send(message: object): void {
    this.frame?.contentWindow?.postMessage(message, '*');
  }

  private answer(
    id: number,
    asked: Effect.Effect<string, { readonly message: string }>,
  ): void {
    this.session?.run(
      Effect.match(asked, {
        onSuccess: (value) => this.send({ kind: 'answer', id, value }),
        onFailure: ({ message }) =>
          this.send({ kind: 'answer', id, error: message }),
      }),
    );
  }

  private readonly receive = (event: MessageEvent): void => {
    const { frame, session } = this;
    if (!session || !frame || event.source !== frame.contentWindow) return;
    // A page may post what it likes; only these mean something here.
    const parsed = Schema.decodeUnknownResult(FrameMessageSchema)(event.data);
    if (Result.isFailure(parsed)) return;
    const message = parsed.success;
    switch (message.kind) {
      case 'size':
        this.height = Math.min(Math.ceil(message.height), MAX_HEIGHT);
        break;
      case 'error':
        this.failure ||= message.text;
        break;
      case 'reply':
        // Only for a person's click or key in the page, so that a page
        // cannot write over what they are typing. The browser says so.
        if (!event.userActivation?.isActive) break;
        // A file of the project may be anyone's, so what it says is sent
        // only once the person has seen it in their message box.
        if (this.fills && this.path === '') session.send(message.text);
        else session.reply(message.text);
        break;
      case 'tell':
        this.told = message.state;
        break;
      case 'used':
        if (event.userActivation?.isActive) session.used(this);
        break;
      case 'point':
        if (this.fills) session.point(this, message.at || undefined);
        break;
      case 'left':
        if (this.fills && event.userActivation?.isActive)
          this.dispatchEvent(new CustomEvent('page-left'));
        break;
      case 'file':
        this.answer(message.id, this.readFile(session, message.path));
        break;
      case 'tex':
        this.answer(
          message.id,
          Effect.try({
            try: () => typeset(message.tex, message.display),
            catch: (cause) =>
              new FormulaInvalid({ message: toErrorMessage(cause) }),
          }),
        );
        break;
      case 'drawn':
        this.looks.get(message.id)?.answer(message.report);
        break;
    }
  };

  override render(): TemplateResult {
    return html`${
      this.asking === ''
        ? nothing
        : renderNotice({
            tone: 'warning',
            body: `This page wants to read files of your project, first ${this.asking}. What it reads could leave your computer, so allow only a page you trust.`,
            actions: renderLabeledActionButton({
              kind: 'secondary',
              text: 'Let it read',
              onClick: () => this.letRead(),
            }),
          })
    }${
      this.page === ''
        ? nothing
        : html`<iframe
            sandbox="allow-scripts"
            title=${this.alt || 'Interactive view'}
            style=${styleMap({ height: this.fills ? undefined : `${this.height}px` })}
            .srcdoc=${this.page}
            @load=${this.frameLoaded}
          ></iframe>`
    }${
      this.failure === ''
        ? nothing
        : renderNotice({
            tone: 'danger',
            role: 'alert',
            body: `${
              this.page === ''
                ? 'This view could not be shown.'
                : 'This view reported an error.'
            } ${this.failure}`,
            actions: renderLabeledActionButton({
              kind: 'secondary',
              text: 'Ask for a fix',
              onClick: () =>
                this.session?.reply(
                  `The interactive view ${this.path || this.alt || 'in your answer'} reported an error: ${this.failure}\nPlease fix it.`,
                ),
            }),
          })
    }`;
  }
}

/**
 * The page at `path` as `session` would show it, drawn out of sight. It lies
 * over the app, too faint to change a pixel, and `inert` lets clicks through:
 * a browser draws about one frame a second of a page that is off screen,
 * covered or fully transparent, and an animation would seem to stand still.
 */
export const drawPage = (
  { path, width, script }: Omit<PageLook, 'open'>,
  session: PageSession,
): Effect.Effect<PageReport> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const view = document.createElement('live-view');
      view.path = path;
      view.letRead();
      // Not among the pages the person sees.
      view.session = { ...session, pages: new Set() };
      view.inert = true;
      Object.assign(view.style, {
        position: 'fixed',
        inset: '0 auto auto 0',
        zIndex: '2147483647',
        margin: '0',
        // As wide as a reply is here, unless another width is asked for.
        width: width === undefined ? 'min(700px, 100vw)' : `${width}px`,
        opacity: '0.001',
      });
      return view;
    }),
    (view) =>
      Effect.map(
        // Asked before the page starts loading, so no answer comes too early.
        Effect.all(
          [view.look(script), Effect.sync(() => document.body.append(view))],
          { concurrency: 'unbounded' },
        ),
        ([report]) => report,
      ),
    (view) => Effect.sync(() => view.remove()),
  );

declare global {
  interface MessageEvent {
    /** The sender's own, from a `postMessage` that includes it (Chromium,
     *  not yet in the DOM library). */
    readonly userActivation?: UserActivation;
  }
  interface HTMLElementTagNameMap {
    'live-view': LiveView;
  }
}
