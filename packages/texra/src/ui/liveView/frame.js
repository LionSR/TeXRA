// Runs in a live view's frame before the page's own code. The frame has an
// opaque origin, a process of its own and no network, so what a page needs
// from outside it is asked for by message and `LiveView.ts` decides. What is
// here is for the page's convenience, and the page could replace any of it:
// the app trusts nothing the frame says.
(() => {
  const own = document.currentScript;
  const { nonce } = own;
  const { folder, linesBefore } = own.dataset;
  own.remove();

  // A content policy does not cover WebRTC. The desktop app closes it for its
  // whole page; elsewhere this keeps a page from using it by accident, and one
  // set on it can take it from a frame of its own.
  delete globalThis.RTCPeerConnection;
  delete globalThis.webkitRTCPeerConnection;

  const app = parent;
  const post = (message) =>
    app.postMessage(message, {
      targetOrigin: '*',
      includeUserActivation: true,
    });

  // --------------------------------------------------------------- requests

  const waiting = new Map();
  let nextId = 0;
  const ask = (message) =>
    new Promise((resolve, reject) => {
      const id = ++nextId;
      waiting.set(id, { resolve, reject });
      post({ ...message, id });
    });

  addEventListener('message', ({ source, data }) => {
    if (source !== app) return;
    if (data.kind === 'theme') {
      document.getElementById('live-view-theme').textContent = data.css;
      // A canvas has to be drawn again in the new colors.
      dispatchEvent(new Event('themechange'));
    } else if (data.kind === 'draw') {
      void draw(data);
    } else if (data.kind === 'passed') {
      clearTimeout(resting);
    } else if (data.kind === 'answer') {
      const { resolve, reject } = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error === undefined) resolve(data.value);
      else reject(new Error(data.error));
    }
  });

  // ---------------------------------------------------- what the page reports

  const describe = (value) => {
    if (typeof value === 'string') return value;
    if (value instanceof Error) return `${value.name}: ${value.message}`;
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  };
  const errors = [];
  const said = [];
  const fail = (text) => {
    // A page that draws in a loop fails the same way in every frame.
    if (errors.includes(text)) return;
    errors.push(text);
    post({ kind: 'error', text });
  };
  for (const level of ['debug', 'log', 'info', 'warn', 'error']) {
    const write = console[level].bind(console);
    console[level] = (...values) => {
      write(...values);
      if (said.push(values.map(describe).join(' ')) > 100) said.shift();
    };
  }

  const projectFile = (address) => {
    if (/^([a-z][a-z\d+.-]*:|\/\/|#)/i.test(address)) return undefined;
    const url = new URL(address, `project:///${folder}`);
    return decodeURIComponent(url.pathname.slice(1));
  };
  const readFile = (path) => ask({ kind: 'file', path });

  addEventListener(
    'error',
    (event) => {
      const { target } = event;
      if (target instanceof HTMLImageElement) {
        // An address relative to the page names a file of the project.
        const address = target.getAttribute('src') ?? '';
        const path = projectFile(address);
        if (path === undefined)
          fail(`An image could not be loaded: ${address.slice(0, 200)}`);
        else
          readFile(path).then(
            (url) => {
              target.src = url;
            },
            (error) => fail(error.message),
          );
      } else if (target instanceof Element) {
        fail(`<${target.localName}> could not be loaded.`);
      } else if (!event.message.startsWith('ResizeObserver loop')) {
        const line = event.lineno - Number(linesBefore);
        const where =
          line > 0 && event.filename === document.URL ? ` (line ${line})` : '';
        fail(`${event.message}${where}`);
      }
    },
    true,
  );
  addEventListener('unhandledrejection', ({ reason }) =>
    fail(describe(reason)),
  );
  document.addEventListener('securitypolicyviolation', (event) => {
    // The image's own error, above, reads the file or says what failed.
    if (event.effectiveDirective === 'img-src') return;
    fail(
      event.effectiveDirective === 'script-src-attr'
        ? 'Inline event attributes (onclick="…") do not run here; use addEventListener.'
        : `Blocked: ${event.effectiveDirective} ${event.blockedURI}`,
    );
  });

  // ------------------------------------------------------ what the page gets

  const webFetch = fetch;
  globalThis.fetch = async (input, init) => {
    const path = typeof input === 'string' ? projectFile(input) : undefined;
    return webFetch(path === undefined ? input : await readFile(path), init);
  };

  globalThis.reply = (text) => post({ kind: 'reply', text: String(text) });
  globalThis.tell = (state) =>
    post({ kind: 'tell', state: JSON.stringify(state) });
  for (const type of ['pointerdown', 'pointerup', 'keydown'])
    addEventListener(type, () => post({ kind: 'used' }), true);

  /** What stands under the pointer, in the page's own words: the text the
   *  person marked, else the element's, else where in a drawing it is. */
  const pointedAt = (event) => {
    const oneLine = (text) => text.replaceAll(/\s+/g, ' ').trim();
    const marked = oneLine(getSelection().toString());
    if (marked !== '') return marked;
    const [target] = event.composedPath();
    if (!(target instanceof Element) || target.matches('html, body')) return '';
    if (target.matches('input, select, textarea'))
      return oneLine(
        `${target.labels?.[0]?.textContent ?? target.id}: ${target.value}`,
      );
    const drawing = target.closest('canvas, svg, img');
    // A mark without words is part of what stands around it.
    let part = target;
    while (!drawing && part.textContent.trim() === '' && part.parentElement)
      part = part.parentElement;
    const text = oneLine(part.textContent);
    const says = [...part.childNodes].some(
      (node) => node.nodeType === Node.TEXT_NODE && node.data.trim() !== '',
    );
    // The space between a page's parts says nothing.
    if (
      says ||
      (text !== '' && text.length <= 200 && !part.matches('svg, html, body'))
    )
      return text;
    if (!drawing) return '';
    const box = drawing.getBoundingClientRect();
    const name = drawing.getAttribute('aria-label') ?? drawing.id;
    const [x, y] = [event.clientX - box.x, event.clientY - box.y];
    return `${drawing.localName} ${name} at ${Math.round(x)}, ${Math.round(y)} of ${Math.round(box.width)} × ${Math.round(box.height)}`;
  };
  // A pointer on its way elsewhere points at nothing.
  let resting;
  addEventListener(
    'pointermove',
    (event) => {
      clearTimeout(resting);
      const at = pointedAt(event).slice(0, 200);
      resting = setTimeout(() => post({ kind: 'point', at }), 300);
    },
    true,
  );
  // After a click the keyboard is the message box's again, unless the person
  // clicked where they write. One made with a key has no `detail`.
  addEventListener('click', ({ detail }) => {
    if (detail === 0) return;
    const writes = document.activeElement?.matches(
      "textarea, select, [contenteditable], input:not([type='range'], [type='checkbox'], [type='radio'], [type='color'], [type='button'])",
    );
    if (!writes) post({ kind: 'left' });
  });

  customElements.define(
    'tex-math',
    class extends HTMLElement {
      connectedCallback() {
        this.output ??= this.attachShadow({ mode: 'open' });
        // The parser connects the element before it has read the formula.
        this.changes ??= new MutationObserver(() => this.typeset());
        this.changes.observe(this, {
          childList: true,
          characterData: true,
          subtree: true,
          attributes: true,
        });
        this.typeset();
      }
      disconnectedCallback() {
        this.changes.disconnect();
      }
      async typeset() {
        const tex = this.textContent.trim();
        const display = this.hasAttribute('display');
        const formula = `${display} ${tex}`;
        if (formula === this.typesetting) return;
        this.typesetting = formula;
        const math = tex === '' ? '' : await ask({ kind: 'tex', tex, display });
        if (formula === this.typesetting) this.output.innerHTML = math;
      }
    },
  );

  // A WebGL canvas otherwise loses its drawing before a picture is taken.
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    return getContext.call(
      this,
      type,
      type.startsWith('webgl')
        ? { ...options, preserveDrawingBuffer: true }
        : options,
    );
  };

  const postSize = () =>
    post({
      kind: 'size',
      height: document.documentElement.getBoundingClientRect().height,
    });
  new ResizeObserver(postSize).observe(document.documentElement);
  // A frame scrolled out of sight observes nothing until it is seen.
  addEventListener('load', postSize);

  // -------------------------------------------------- the model looks at it

  /** A frame painted, or a moment in a window that paints none. */
  const painted = () =>
    new Promise((resolve) => {
      requestAnimationFrame(() => resolve());
      setTimeout(resolve, 100);
    });

  /** Runs `code` as the body of an async function. Code that does not parse
   *  reaches the error listener above. */
  const run = (code) => {
    let result;
    globalThis.liveViewRun = (start) => {
      result = start();
    };
    const script = document.createElement('script');
    script.nonce = nonce;
    script.textContent = `liveViewRun(async () => {${code}\n})`;
    document.head.append(script);
    script.remove();
    delete globalThis.liveViewRun;
    return result;
  };

  async function draw({ id, script }) {
    let value;
    try {
      const result = await run(script);
      if (result !== undefined) value = describe(result);
    } catch (error) {
      fail(describe(error));
    }
    await painted();
    while (waiting.size > 0) await painted();
    await painted();
    const { width, height } = document.documentElement.getBoundingClientRect();
    const picture = await takePicture(width, height).then(
      (url) => ({ url, width, height }),
      (error) => fail(`No picture could be taken: ${describe(error)}`),
    );
    post({ kind: 'drawn', id, report: { picture, value, errors, said } });
  }

  /** The page as a picture: a copy of the document, with what only the live
   *  one holds written into it, drawn through an SVG image. */
  async function takePicture(width, height) {
    const twins = new Map();
    // As text: read back from a style object, `all: initial` with some of its
    // properties changed is not valid CSS.
    const addStyle = (twin, css) =>
      twin.setAttribute('style', `${twin.getAttribute('style') ?? ''};${css}`);
    const plain = 'all: initial; color-scheme: inherit';
    const bare = document.createElement('i');
    bare.style = plain;
    const initial = getComputedStyle(bare);
    const copyOf = (node, inComponent) => {
      const twin = node.cloneNode(false);
      if (!(node instanceof Element)) return twin;
      twins.set(node, twin);
      // What a component draws in its shadow root is copied as its content.
      // The root's rules stay behind and the page's are not meant for it, so
      // each element takes its styles along. So does an animated one, which
      // then stands still as it is now. The root of a <tex-math> has no rules.
      const styled =
        inComponent || (node.shadowRoot && node.localName !== 'tex-math');
      const animations = node.getAnimations();
      if (styled || animations.length > 0) {
        const now = getComputedStyle(node);
        const variables = animations
          .flatMap(({ effect }) => effect.getKeyframes().flatMap(Object.keys))
          .filter((name) => name.startsWith('--'));
        const own = [...now, ...variables]
          .map((name) => [name, now.getPropertyValue(name)])
          .filter(([name, value]) => value !== initial.getPropertyValue(name))
          .map((rule) => rule.join(':'));
        addStyle(twin, [plain, ...own].join(';'));
      }
      const slotted = node.localName === 'slot' ? node.assignedNodes() : [];
      const content =
        slotted.length > 0 ? slotted : (node.shadowRoot ?? node).childNodes;
      for (const child of content) twin.append(copyOf(child, styled));
      return twin;
    };
    const root = document.documentElement;
    root.append(bare);
    const copy = copyOf(root, false);
    bare.remove();
    twins.get(bare).remove();
    for (const [element, twin] of twins) {
      if (element instanceof HTMLCanvasElement) {
        // Where no script runs, a canvas is an empty inline element.
        const { display, backgroundColor } = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        addStyle(
          twin,
          `display: ${display === 'inline' ? 'inline-block' : display};
          box-sizing: border-box; width: ${box.width}px; height: ${box.height}px;
          background: url(${element.toDataURL()}) 0 0 / 100% 100% no-repeat content-box border-box ${backgroundColor}`,
        );
      } else if (element instanceof HTMLInputElement) {
        twin.setAttribute('value', element.value);
        twin.toggleAttribute('checked', element.checked);
      } else if (element instanceof HTMLTextAreaElement) {
        twin.textContent = element.value;
      } else if (element instanceof HTMLOptionElement) {
        twin.toggleAttribute('selected', element.selected);
      } else if (element.matches('script, style, link')) {
        twin.remove();
      }
      const { scrollLeft, scrollTop, clientWidth, clientHeight } = element;
      if (element !== root && (scrollLeft !== 0 || scrollTop !== 0)) {
        // A copy starts unscrolled, unless something in it asks to be in view:
        // this covers what shows now.
        const shown = document.createElement('i');
        shown.style = `all: initial; position: absolute; left: ${scrollLeft}px; top: ${scrollTop}px; width: ${clientWidth}px; height: ${clientHeight}px; scroll-initial-target: nearest`;
        if (getComputedStyle(element).position === 'static')
          addStyle(twin, 'position: relative');
        twin.append(shown);
      }
    }
    const style = document.createElement('style');
    style.textContent = [
      ...document.styleSheets,
      ...document.adoptedStyleSheets,
    ]
      .filter((sheet) => !sheet.disabled)
      .map((sheet) => {
        const rules = [...sheet.cssRules].map((rule) => rule.cssText);
        return `@media ${sheet.media.mediaText || 'all'} {${rules.join('\n')}}`;
      })
      .concat(
        '*, ::before, ::after { animation: none !important; transition: none !important }',
      )
      .join('\n');
    copy.querySelector('head').append(style);
    const page = new XMLSerializer().serializeToString(copy);
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" style="background:var(--surface)"><foreignObject width="100%" height="100%">${page}</foreignObject></svg>`,
    )}`;
    await image.decode();
    // Detailed enough to read, and within what every model accepts.
    const scale = Math.min(2, 1500 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext('2d');
    context.scale(scale, scale);
    context.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL();
  }
})();
