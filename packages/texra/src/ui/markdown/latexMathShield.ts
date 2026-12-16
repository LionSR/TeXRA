// LaTeX math shields: the bounded inline-dollar scanner and the combined
// environment + span shield.

import {
  applyEnvironmentShields,
  type BegEndEnvironmentProbe,
} from './begEndEnvironmentProbe';
import {
  DISPLAY_MATH_SPAN_PATTERNS,
  protectPatternsInto,
  holdPlaceholder,
  placeholderRestorer,
  selectPlaceholderTag,
} from './latexPlaceholders';

// An opener needs a non-space body and cannot follow a backslash or
// digit. Its first possible closer is a dollar after a non-space,
// non-backslash character, before any line break or HTML tag the terminal
// reads. One-letter tags count only when closing, since $0<p>1$ is math.
//
// Subsequent openers have the same or a later boundary. Keep it until an
// opener passes it, so a line of currency amounts takes one linear scan.
function protectRenderInlineDollarSpans(
  content: string,
  tag: string,
  items: string[],
): string {
  const boundary =
    /(?<![\\\s])\$|[\n\r\u2028\u2029]|<\/?(?:strong|em|code|div|blockquote|h[1-6])[\s/>]|<\/[bip]\s*>/giu;
  let end: RegExpExecArray | null = null;
  const pieces: string[] = [];
  let copiedUntil = 0;
  for (const { index } of content.matchAll(/(?<![\\\d])\$(?=\S)/gu)) {
    if (index < copiedUntil) continue;
    if (!end || end.index <= index) {
      boundary.lastIndex = index + 1;
      end = boundary.exec(content);
    }
    // A dollar immediately after the opener is part of the body.
    if (end?.index === index + 1 && end[0] === '$')
      end = boundary.exec(content);
    if (!end) break;
    // A digit after the first closer rejects this opener. Do not retry
    // with a later closer.
    if (end[0] !== '$' || /\d/.test(content.charAt(end.index + 1))) continue;

    pieces.push(content.slice(copiedUntil, index));
    copiedUntil = end.index + 1;
    pieces.push(holdPlaceholder(items, tag, content.slice(index, copiedUntil)));
  }
  if (copiedUntil === 0) return content;
  pieces.push(content.slice(copiedUntil));
  return pieces.join('');
}

export function protectLatexMathSpansWithEnvironment(
  content: string,
  environmentProbe: BegEndEnvironmentProbe,
): {
  content: string;
  restore: (value: string) => string;
} {
  const items: string[] = [];
  const selectedTag = selectPlaceholderTag(content, 'LATEX-MATH');
  // Probe and shield environments against the pre-inline-shield content so the
  // closer search sees the same literal `\end{name}` texmath's lazy block
  // regex sees. Inline/display spans are shielded afterwards; the shared
  // fixpoint restore still resolves a `\begin{…}…\end{…}` placeholder nested
  // inside a later `$$…$$` / `\[…\]` fence.
  const matches = environmentProbe.collect(content);
  const envProtected = applyEnvironmentShields(
    content,
    matches,
    selectedTag,
    items,
  );
  const patternProtected = protectPatternsInto(
    envProtected,
    DISPLAY_MATH_SPAN_PATTERNS,
    selectedTag,
    items,
    true,
  );
  return {
    content: protectRenderInlineDollarSpans(
      patternProtected,
      selectedTag,
      items,
    ),
    restore: placeholderRestorer(selectedTag, items),
  };
}
