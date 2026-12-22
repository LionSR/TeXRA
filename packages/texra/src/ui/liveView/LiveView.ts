/**
 * An interactive view a model wrote: a web page drawn in the conversation,
 * from a fence of the answer (`source`) or from a file of the project
 * (`path`). The page is any HTML, CSS and JavaScript. It runs in a sandboxed
 * frame, an origin and a process apart from the app, and reaches the app only
 * by the messages answered here: a project file to read, a formula to
 * typeset, a text for the reader's message box.
 */

// Third-party imports
import { Duration, Effect, Result, Schema } from 'effect';
import katex from 'katex';
import { css, html, nothing, type TemplateResult } from 'lit';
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
import { SessionUiEvents, type PageSession } from '@ui/progress/uiEvents';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { onWaColorSchemeChange } from '@ui/wa/waColorScheme';
import { pageDocument, textOf, themeStyles } from './pageDocument';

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
  Schema.Struct({ kind: Schema.Literal('drawn'), report: PageReportSchema }),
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
export class LiveView extends TexraElement {
  static override styles = [
    TexraElement.styles,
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

      .failure {
        color: var(--color-error);
        font-size: var(--font-size);
      }
    `,
  ];

  /** The page itself, or the project file that holds it. */
  @property() source = '';
  @property() path = '';
  /** What the answer calls it. */
  @property() alt = '';
  /** The conversation it is drawn in, asked for when none is given. */
  @property({ attribute: false }) session?: PageSession;

  @state() private page = '';
  @state() private height = FIRST_HEIGHT;
  /** What went wrong first, which the rest usually follows from. */
  @state() private failure = '';
  @query('iframe') private readonly frame?: HTMLIFrameElement;

  private stopFollowingTheme?: () => void;
  /** The model's own look at the page, answered once it has loaded. */
  private looking?: {
    readonly script: string;
    readonly answer: (report: PageReport) => void;
  };

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.session)
      this.dispatchEvent(
        SessionUiEvents.page((session) => {
          this.session = session;
        }),
      );
    window.addEventListener('message', this.receive);
    this.stopFollowingTheme = onWaColorSchemeChange(() =>
      this.send({ kind: 'theme', css: themeStyles(this) }),
    );
    this.session?.run(this.load(this.session));
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener('message', this.receive);
    this.stopFollowingTheme?.();
  }

  private load({ readFile }: PageSession): Effect.Effect<void> {
    const { path } = this;
    const source =
      path === ''
        ? Effect.succeed(this.source)
        : Effect.flatMap(readFile(path), textOf);
    return source.pipe(
      Effect.flatMap((html) =>
        pageDocument({
          html,
          folder: path.slice(0, path.lastIndexOf('/') + 1),
          theme: themeStyles(this),
          nonce: scriptNonce(),
          readFile,
        }),
      ),
      Effect.match({
        onSuccess: (page) => {
          this.page = page;
        },
        onFailure: ({ message }) => {
          this.failure = message;
          this.looking?.answer(this.unfinished([message]));
        },
      }),
    );
  }

  /** The page after `script` ran in it, as the model that wrote it sees it. */
  look(script: string): Effect.Effect<PageReport> {
    return Effect.callback<PageReport>((resume) => {
      this.looking = {
        script,
        answer: (report) => resume(Effect.succeed(report)),
      };
    }).pipe(
      Effect.timeoutOrElse({
        duration: LOOK_WITHIN,
        orElse: () =>
          Effect.sync(() =>
            this.unfinished([
              ...(this.failure === '' ? [] : [this.failure]),
              `The page was still busy after ${Duration.format(LOOK_WITHIN)}.`,
            ]),
          ),
      }),
    );
  }

  private unfinished(errors: readonly string[]): PageReport {
    return { errors, said: [] };
  }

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
        if (event.userActivation?.isActive) session.reply(message.text);
        break;
      case 'file':
        this.answer(message.id, session.readFile(message.path));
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
        this.looking?.answer(message.report);
        break;
    }
  };

  override render(): TemplateResult {
    return html`${
      this.page === ''
        ? nothing
        : html`<iframe
            sandbox="allow-scripts"
            title=${this.alt || 'Interactive view'}
            style=${styleMap({ height: `${this.height}px` })}
            .srcdoc=${this.page}
            @load=${() => {
              if (this.looking)
                this.send({ kind: 'draw', script: this.looking.script });
            }}
          ></iframe>`
    }${
      this.failure === ''
        ? nothing
        : html`<div class="failure">
            ${
              this.page === ''
                ? 'This view could not be shown.'
                : 'This view reported an error.'
            }
            ${this.failure}
            ${renderLabeledActionButton({
              kind: 'link',
              text: 'Ask for a fix',
              onClick: () =>
                this.session?.reply(
                  `The interactive view ${this.path || this.alt || 'in your answer'} reported an error: ${this.failure}\nPlease fix it.`,
                ),
            })}
          </div>`
    }`;
  }
}

/**
 * The page at `path` as `session` would show it, drawn out of sight. It lies
 * behind the app, in place and transparent: a browser stops painting a frame
 * that is hidden or off screen.
 */
export const drawPage = (
  { path, width, script }: PageLook,
  session: PageSession,
): Effect.Effect<PageReport> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const view = document.createElement('live-view');
      view.path = path;
      view.session = session;
      view.inert = true;
      Object.assign(view.style, {
        position: 'fixed',
        inset: '0 auto auto 0',
        zIndex: '-1',
        margin: '0',
        // As wide as a reply is here, unless another width is asked for.
        width: width === undefined ? 'min(700px, 100vw)' : `${width}px`,
        opacity: '0',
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
