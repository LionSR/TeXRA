// Third-party imports
import { Result } from 'effect';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

// Local imports - live view
import { openViewRealm } from '@ui/liveView/viewRealm';

// Local imports - progress view
import { renderMarkdownHtml } from '@ui/progress/formatters/markdownRenderer';

function renderToDocument(markdown: string): Document {
  const rendered = renderMarkdownHtml(markdown);
  return new JSDOM(`<main>${rendered}</main>`).window.document;
}

describe('renderMarkdownHtml security', () => {
  it('escapes raw HTML before rendering markdown output', () => {
    const doc = renderToDocument('<script>alert(1)</script>');

    expect(doc.querySelector('script')).toBeNull();
    expect(doc.body.textContent).toContain('<script>alert(1)</script>');
  });

  it('escapes restored LaTeX reference labels before HTML insertion', () => {
    const label = 'bad" onclick="alert(1)<img src=x>';
    const doc = renderToDocument(`See \\ref{${label}}.`);
    const ref = doc.querySelector('.latex-ref');

    expect(ref).not.toBeNull();
    expect(ref?.getAttribute('onclick')).toBeNull();
    expect(ref?.getAttribute('data-label')).toBe(label);
    expect(ref?.textContent).toBe(`\\ref{${label}}`);
    expect(doc.querySelector('img')).toBeNull();
  });

  it('keeps a macro one message defines out of the next message', () => {
    renderToDocument(String.raw`$\gdef\leaked{LEAKED}\leaked$`);
    const next = renderToDocument(String.raw`$\leaked$`);

    expect(next.body.textContent).not.toContain('LEAKED');
  });
});

describe('live view code', () => {
  const start = async (source: string) => {
    const realm = await openViewRealm(source);
    const rendering = realm.start();
    realm.dispose();
    return rendering;
  };

  it('reaches nothing of the page, draws only known nodes and cannot hold it', async () => {
    const reached = await start(`function App() {
      const names = ['document', 'window', 'fetch', 'process', 'setTimeout'];
      return <Column>{names.filter((name) => name in globalThis).length}</Column>;
    }`);
    expect(reached).toEqual(
      Result.succeed([{ tag: 'Column', children: ['0'] }]),
    );

    const forged = await start(`function App() {
      JSON.stringify = () => '[{"tag":"script","children":[]}]';
      globalThis.__view = { start: () => '[{"tag":"script"}]' };
    }
    __view = { start: () => '[{"tag":"script"}]' };`);
    expect(Result.isFailure(forged)).toBe(true);

    expect(await start('function App() { for (;;); }')).toEqual(
      Result.fail('It ran for more than 500 ms.'),
    );
  });
});
