/**
 * Runs a live view's code: JSX compiled to JavaScript, evaluated in a QuickJS
 * runtime of its own. That runtime is an interpreter inside the page, so the
 * code reaches no DOM, network, storage or timer; it can only return the tree
 * of `viewNode.ts`. Each call is bounded in time and the runtime in memory.
 */

import variant from '@jitl/quickjs-singlefile-browser-release-sync';
import { Result, Schema } from 'effect';
import {
  newQuickJSWASMModuleFromVariant,
  shouldInterruptAfterDeadline,
  type QuickJSHandle,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import { transform } from 'sucrase';

import { toErrorMessage } from '@texra-ai/worldline/schemas';

import REALM from './realm.js?raw';
import { ViewTreeSchema, type ViewNode } from './viewNode';

const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024;
const STACK_LIMIT_BYTES = 512 * 1024;
/** Longest one rendering may hold the page. */
const CALL_BUDGET_MS = 500;

/** A rendering, or what went wrong in the words a reader sees. */
export type Rendering = Result.Result<readonly ViewNode[], string>;

export interface ViewRealm {
  /** Starts the view and renders it. */
  readonly start: () => Rendering;
  /** Calls the function numbered `handler` with a control's new value, and
   *  renders again. */
  readonly dispatch: (handler: number, value: unknown) => Rendering;
  readonly dispose: () => void;
}

let engine: Promise<QuickJSWASMModule> | undefined;

/** The interpreter, compiled when the page's first view opens and shared by
 *  the rest. A failed load is dropped, so the next view tries again. */
async function loadEngine(): Promise<QuickJSWASMModule> {
  engine ??= newQuickJSWASMModuleFromVariant(variant);
  try {
    return await engine;
  } catch (error) {
    engine = undefined;
    throw error;
  }
}

/** How a throw reads: QuickJS reports a missed deadline only as this error. */
function failureText(thrown: unknown): string {
  const { name, message } = Object(thrown);
  if (name === 'InternalError' && message === 'interrupted')
    return `It ran for more than ${CALL_BUDGET_MS} ms.`;
  return typeof message === 'string' ? `${name}: ${message}` : String(thrown);
}

export async function openViewRealm(source: string): Promise<ViewRealm> {
  const quickJs = await loadEngine();
  const runtime = quickJs.newRuntime({
    memoryLimitBytes: MEMORY_LIMIT_BYTES,
    maxStackSizeBytes: STACK_LIMIT_BYTES,
  });
  const context = runtime.newContext();
  const bridge = context.unwrapResult(context.evalCode(REALM, 'realm.js'));
  context.setProp(context.global, '__view', bridge);
  bridge.dispose();

  const dump = (handle: QuickJSHandle): unknown => context.dump(handle);
  /** Evaluates code whose value is the rendered tree's JSON text. */
  const render = (code: string): Rendering => {
    runtime.setInterruptHandler(
      shouldInterruptAfterDeadline(Date.now() + CALL_BUDGET_MS),
    );
    const evaluated = context.evalCode(code, 'view.jsx');
    if (evaluated.error)
      return Result.fail(failureText(evaluated.error.consume(dump)));
    return Result.mapError(
      Schema.decodeUnknownResult(ViewTreeSchema)(evaluated.value.consume(dump)),
      toErrorMessage,
    );
  };

  return {
    start: () => {
      const compiled = Result.try({
        try: () =>
          transform(source, {
            transforms: ['jsx'],
            jsxPragma: 'h',
            jsxFragmentPragma: 'Fragment',
            production: true,
          }).code,
        catch: toErrorMessage,
      });
      return Result.flatMap(compiled, (code) =>
        render(`${code}\n;__view.start(App);`),
      );
    },
    dispatch: (handler, value) =>
      render(
        `__view.dispatch(${handler}, ${JSON.stringify(JSON.stringify(value))});`,
      ),
    dispose: () => {
      context.dispose();
      runtime.dispose();
    },
  };
}
