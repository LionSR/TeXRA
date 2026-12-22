/**
 * What a live view's code sees, evaluated in its sandbox before that code
 * (`viewRealm.ts`). A component returns elements, `render` calls every
 * component and writes the tree that is left as JSON, and each function a
 * control was given is replaced by its number, which `dispatch` calls. The
 * host never holds an object of the view, and only JSON text crosses.
 */
'use strict';
(() => {
  const { parse, stringify } = JSON;
  /** Points a curve given as a function is drawn through. */
  const SAMPLES = 240;
  /** Series one plot tells apart by color. */
  const MAX_SERIES = 6;
  const HOST_TAGS = [
    'Column',
    'Row',
    'Markdown',
    'Slider',
    'Select',
    'Switch',
    'Button',
    'PlotArea',
  ];

  /** Each mounted component's state, by its place in the tree. */
  let mounted = new Map();
  let handlers = [];
  /** The component being called: its cells, and the next one it reads. */
  let current;

  const cell = (make) => {
    if (current === undefined)
      throw new Error('useState and useMemo work only inside a component.');
    const { cells } = current;
    const index = current.next++;
    if (index === cells.length) cells.push(make());
    return cells[index];
  };
  const useState = (initial) => {
    const own = cell(() => ({
      value: typeof initial === 'function' ? initial() : initial,
    }));
    const set = (next) => {
      own.value = typeof next === 'function' ? next(own.value) : next;
    };
    return [own.value, set];
  };
  const useMemo = (make, deps) => {
    const own = cell(() => ({}));
    if (
      own.deps === undefined ||
      deps === undefined ||
      deps.some((dep, index) => !Object.is(dep, own.deps[index]))
    ) {
      own.value = make();
      own.deps = deps;
    }
    return own.value;
  };

  const h = (type, props, ...children) => ({
    type,
    props: {
      ...props,
      children: children.length > 0 ? children : props?.children,
    },
  });
  const Fragment = ({ children }) => children;
  /** Text with its backslashes as written, so TeX needs no escaping. */
  const md = (strings, ...values) =>
    h('Markdown', { text: String.raw(strings, ...values) });

  const sample = (f, x) => {
    if (!Array.isArray(x))
      throw new TypeError('<Plot> needs x={[from, to]} to draw a function.');
    const [from, to] = x;
    return Array.from({ length: SAMPLES + 1 }, (_, index) => {
      const at = from + ((to - from) * index) / SAMPLES;
      return [at, f(at)];
    });
  };
  const Plot = ({ x, lines = [], dots = [], ...rest }) => {
    if (lines.length + dots.length > MAX_SERIES)
      throw new RangeError(`<Plot> shows at most ${MAX_SERIES} series.`);
    return h('PlotArea', {
      ...rest,
      x,
      lines: lines.map(({ label, f, points }) => ({
        label,
        points: typeof f === 'function' ? sample(f, x) : points,
      })),
      dots,
    });
  };

  const joinText = (nodes) => {
    const joined = [];
    for (const node of nodes) {
      if (typeof node === 'string' && typeof joined.at(-1) === 'string')
        joined[joined.length - 1] += node;
      else joined.push(node);
    }
    return joined;
  };

  /** A prop as the host reads it. */
  const written = (value) => {
    if (typeof value === 'function') return handlers.push(value) - 1;
    return value?.type === 'Markdown' ? value.props.text : value;
  };

  const expand = (node, place, next) => {
    if (node === null || node === undefined || typeof node === 'boolean')
      return [];
    if (Array.isArray(node))
      return node.flatMap((child, index) =>
        expand(child, `${place}/${child?.props?.key ?? index}`, next),
      );
    if (typeof node !== 'object') return [String(node)];
    const { type, props } = node;
    if (typeof type === 'function') {
      const own = `${place}/${type.name}`;
      const cells = mounted.get(own) ?? [];
      next.set(own, cells);
      current = { cells, next: 0 };
      const output = type(props);
      current = undefined;
      return expand(output, own, next);
    }
    if (typeof type !== 'string')
      throw new TypeError('A component returned an object that is no element.');
    if (!HOST_TAGS.includes(type))
      throw new TypeError(`A live view has no <${type}>.`);
    const { children, ...rest } = props;
    return [
      {
        ...Object.fromEntries(
          Object.entries(rest).map(([name, value]) => [name, written(value)]),
        ),
        tag: type,
        children: joinText(expand(children, `${place}/${type}`, next)),
      },
    ];
  };

  let root;
  const render = () => {
    handlers = [];
    const next = new Map();
    const tree = joinText(expand(h(root, {}), '', next));
    // A component no longer drawn loses its state.
    mounted = next;
    return stringify(tree);
  };

  Object.assign(globalThis, { h, Fragment, md, Plot, useState, useMemo });
  for (const tag of ['Column', 'Row', 'Slider', 'Select', 'Switch', 'Button'])
    globalThis[tag] = tag;

  return {
    start: (component) => {
      root = component;
      return render();
    },
    dispatch: (handler, value) => {
      handlers[handler](parse(value));
      return render();
    },
  };
})();
