// Third-party imports
import { Text, Transform, type TextProps } from 'ink';

// Local imports - terminal
import { osc } from '@cli/runtime/terminal/ansiEscapes';
import { supportsTerminalHyperlinks } from '@cli/runtime/terminal/hyperlinks';

const CLOSE_LINK = osc('8;;', 'st');

// Ink strips all incoming OSC sequences. Only after that pass, use the
// address printed in [url] or (url) as its own target. Require both ends
// on the same line so a partial address never points somewhere else.
function linkVisibleAddresses(line: string): string {
  return line.replaceAll(
    /(\[|\()((?:https?:\/\/|mailto:)[a-z0-9._~:/?#@!$&'*+,;=%-]+)(\]|\))/gi,
    (match: string, left: string, url: string, right: string) => {
      if ((left === '[') !== (right === ']') || !URL.canParse(url))
        return match;
      return left + osc('8;;' + url, 'st') + url + CLOSE_LINK + right;
    },
  );
}

/** Make complete, visible web and mail addresses clickable in an Ink row. */
export function LinkedText(
  props: TextProps & { readonly children: string },
): React.JSX.Element {
  const text = <Text {...props} />;
  if (
    !/(?:\[|\()(?:https?:\/\/|mailto:)/i.test(props.children) ||
    !supportsTerminalHyperlinks()
  ) {
    return text;
  }
  return <Transform transform={linkVisibleAddresses}>{text}</Transform>;
}
