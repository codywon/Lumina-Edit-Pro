import { Markdown } from 'tiptap-markdown';

interface InlineRange {
  start: number;
  end: number;
  delimiter: string;
}

function patchSerializerState(state: any) {
  if (!state || state.__luminaSafeInlinePatched) {
    return;
  }
  state.__luminaSafeInlinePatched = true;

  // prosemirror-markdown flushes pending block breaks & `>` blockquote prefixes AFTER
  // markString(open=true) records `this.out.length`; advance `start` to the delimiter.
  state.normalizeInline = function normalizeInline(inline: InlineRange) {
    let { start, end, delimiter } = inline;
    while (
      start < end &&
      !this.out.startsWith(delimiter, start) &&
      /[\s>]/.test(this.out.charAt(start))
    ) {
      start += 1;
    }
    return {
      ...inline,
      start,
    };
  };
}

/**
 * Wraps tiptap-markdown's Markdown extension to prevent `trimInline` from shifting past
 * blockquote `> ` prefixes emitted after `markString(open=true)` inside `hardBreak` /
 * multi-paragraph blockquotes.
 */
export const SafeMarkdown = Markdown.extend({
  onBeforeCreate(props) {
    this.parent?.(props);
    const serializer = (this.editor.storage as any).markdown?.serializer;
    if (!serializer) {
      return;
    }

    const proto = Object.getPrototypeOf(serializer);
    const nodesDescriptor = Object.getOwnPropertyDescriptor(proto, 'nodes');
    const nodesGetter = nodesDescriptor?.get;
    if (!nodesGetter) {
      return;
    }

    Object.defineProperty(serializer, 'nodes', {
      configurable: true,
      get() {
        const baseNodes = nodesGetter.call(this) as Record<string, (...args: any[]) => any>;
        const wrapped: Record<string, (...args: any[]) => any> = {};
        for (const [name, fn] of Object.entries(baseNodes)) {
          wrapped[name] =
            typeof fn === 'function'
              ? (state: any, ...rest: any[]) => {
                  patchSerializerState(state);
                  return fn(state, ...rest);
                }
              : fn;
        }
        return wrapped;
      },
    });
  },
});
