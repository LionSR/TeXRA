import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/dialog/dialog.js';
import '@awesome.me/webawesome/dist/components/input/input.js';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { Effect, Semaphore, type ManagedRuntime } from 'effect';
import { html, nothing, render } from 'lit';
import {
  botReviewLabels,
  type BotReview,
} from '@texra/shared/session/botReview';
import { RpcServer, type RpcMessage } from 'effect/rpc';

import { serveOverMessages } from '@texra/shared/rpcOverMessages';
import { isCommitEnter } from '@ui/wa/keyActivation';
import {
  DESKTOP_PROMPT_COMMANDS,
  DesktopPromptRpcs,
} from '../shared/desktopPromptMessages';
import { createOverlayDialog } from './overlayDialog';
import { postToMain } from './messageRoutes';

interface DesktopPromptOverlay {
  /** One message of main's prompt client. */
  receive(message: RpcMessage.FromClientEncoded): void;
}

/** One prompt as main asks it, and what answers it. */
interface Prompt {
  readonly prompt: string;
  readonly password: boolean;
  readonly answer: (value: string | null) => void;
}

/**
 * Renders main's text and password prompts in the desktop renderer: it
 * serves `DesktopPromptRpcs` on `runtime`, for the page's life, one prompt
 * on screen at a time; a newer one answers the one it replaces with null.
 */
export function createDesktopPromptOverlay(
  appRoot: HTMLElement,
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  hasUnsavedChanges: (key: string) => boolean | null,
): DesktopPromptOverlay {
  const form = document.createElement('form');
  form.classList.add('desktop-prompt-form');

  const input = document.createElement('wa-input');
  input.classList.add('desktop-prompt-input');
  input.autocomplete = 'off';
  input.spellcheck = false;

  const actions = document.createElement('div');
  actions.classList.add('desktop-overlay-actions');

  render(
    html`${renderLabeledActionButton({
      text: 'Cancel',
      kind: 'secondary',
      onClick: () => answer(null),
    })}${renderLabeledActionButton({
      text: 'Save',
      kind: 'primary',
      // The shared button helper always renders type="button", so submit is
      // driven explicitly rather than relying on native type="submit".
      onClick: () => form.requestSubmit(),
    })}`,
    actions,
  );
  form.append(input, actions);

  const shell = createOverlayDialog({
    appRoot,
    prefix: 'desktop-prompt',
    closeLabel: 'Cancel',
    title: 'Input',
    content: form,
  });
  const dialog = shell.dialog;
  let current: Prompt | undefined;

  function answer(value: string | null): void {
    const request = current;
    if (!request) return;
    current = undefined;
    request.answer(value);
    dialog.open = false;
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    answer(input.value ?? '');
  });
  input.addEventListener('keydown', (event) => {
    if (!isCommitEnter(event)) return;
    event.preventDefault();
    form.requestSubmit();
  });
  // The close button's tooltip fires its own show and hide events, which
  // bubble here; only the dialog's own open or close answers the prompt.
  dialog.addEventListener('wa-hide', (event) => {
    if (event.target === dialog) answer(null);
  });
  dialog.addEventListener('wa-after-show', (event) => {
    if (event.target === dialog) input.focus();
  });

  function open(message: Prompt): void {
    current?.answer(null);
    current = message;
    // The prompt is the dialog's title, so the input carries no second
    // visible label.
    shell.titleEl.textContent = message.prompt;
    input.type = message.password ? 'password' : 'text';
    input.setAttribute('aria-label', message.prompt);
    input.value = '';
    dialog.setAttribute('aria-label', message.prompt);
    dialog.open = true;
    void input.updateComplete.then(() => {
      if (current === message) input.focus();
    });
  }

  // A later tool call must never change the destination under a person's
  // pointer. Each review owns its own dialog until Web Awesome finishes hiding it.
  const reviews = Semaphore.makeUnsafe(1);
  const reviewBot = (review: BotReview) =>
    reviews.withPermit(
      Effect.callback<boolean>((resume) => {
        const { kind } = review;
        const [title, action] = botReviewLabels(review);
        const modal = document.createElement('wa-dialog');
        modal.classList.add('desktop-overlay', 'desktop-review');
        modal.label = title;
        modal.lightDismiss = false;
        const cancel = renderLabeledActionButton({
          text: 'Cancel',
          kind: 'secondary',
          slot: 'footer',
          onClick: () => {
            modal.open = false;
          },
        });
        let approved = false;
        const confirm = renderLabeledActionButton({
          text: action,
          kind: 'primary',
          slot: 'footer',
          onClick: () => {
            if (!modal.open || modal.inert) return;
            approved = true;
            modal.open = false;
          },
        });
        const label =
          kind === 'send' || kind === 'slack' ? 'Message' : 'Instructions';
        render(
          html`
            <dl>
              ${
                review.kind === 'slack'
                  ? html`<dt>From</dt>
                      <dd><bdi>@${review.member}</bdi></dd>
                      <dt>To</dt>
                      <dd><bdi>${review.channel}</bdi></dd>
                      ${
                        review.thread
                          ? html`<dt>Thread</dt>
                              <dd>${review.thread}</dd>`
                          : nothing
                      }`
                  : html`<dt>Project</dt>
                      <dd><bdi>${review.project}</bdi></dd>`
              }
              ${
                review.kind === 'start'
                  ? html`<dt>Model</dt>
                      <dd>${review.model ?? 'Project default'}</dd>`
                  : nothing
              }
              ${
                review.kind === 'send'
                  ? html`<dt>Task</dt>
                      <dd>
                        <bdi>${review.title}</bdi> <code>${review.task}</code>
                      </dd>`
                  : nothing
              }
            </dl>
            ${
              'instruction' in review
                ? html` <section>
                    <h3>${label}</h3>
                    <div
                      class="review-text"
                      tabindex="0"
                      role="region"
                      aria-label=${label}
                      dir="auto"
                      .textContent=${review.instruction}
                    ></div>
                  </section>`
                : nothing
            }
            ${cancel}${confirm}
          `,
          modal,
        );
        modal
          .querySelector('wa-button[slot="footer"]')
          ?.setAttribute('autofocus', '');
        // Escape and the close button start hiding before 'open' changes.
        // A click during that animation must not change a cancellation.
        modal.addEventListener('wa-hide', (event) => {
          if (event.target === modal) modal.inert = true;
        });
        modal.addEventListener('wa-after-hide', (event) => {
          if (event.target !== modal) return;
          modal.remove();
          resume(Effect.succeed(approved));
        });
        appRoot.append(modal);
        // Opening on first render skips Web Awesome's normal autofocus and
        // focus restoration. Let it mount closed before asking it to show.
        void modal.updateComplete.then(() => {
          if (modal.isConnected) modal.open = true;
        });
        return Effect.sync(() => modal.remove());
      }),
    );

  const served = runtime.runSync(
    serveOverMessages((_main, message) =>
      Effect.sync(() =>
        postToMain({ command: DESKTOP_PROMPT_COMMANDS.ANSWER, message }),
      ),
    ),
  );
  runtime.runFork(
    RpcServer.make(DesktopPromptRpcs).pipe(
      Effect.provide(
        DesktopPromptRpcs.toLayer({
          reviewBot,
          hasUnsavedChanges: ({ key }) =>
            Effect.sync(() => hasUnsavedChanges(key)),
          // Main stops waiting (its asker gave up) without closing the
          // prompt: what the user answers then goes nowhere, as before.
          prompt: (request) =>
            Effect.callback<string | null>((resume) => {
              open({
                ...request,
                answer: (value) => resume(Effect.succeed(value)),
              });
            }),
        }),
      ),
      Effect.provideService(RpcServer.Protocol, served.protocol),
    ),
  );

  return {
    receive: (message) => runtime.runFork(served.receive('main', message)),
  };
}
