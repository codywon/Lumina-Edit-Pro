// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { CalloutExtension, calloutPluginKey, renderCalloutBadge } from './calloutExtension';

describe('CalloutExtension XSS safety & multi-step updates', () => {
  it('renders custom callout titles as plain text rather than HTML markup', () => {
    const payload = '<img src=x onerror=alert(1)>';
    const badge = renderCalloutBadge('note', payload);

    expect(badge.querySelector('img')).toBeNull();
    expect(badge.querySelector('svg')).not.toBeNull();
    expect(badge.querySelector('.callout-title')?.textContent).toBe(payload);
  });

  it('recomputes callout decorations when a multi-step transaction shifts positions before editing the blockquote', () => {
    const editor = new Editor({
      extensions: [StarterKit, CalloutExtension],
      content: '<p>intro</p><blockquote><p>[!NOTE] Title</p></blockquote>',
    });

    const initialDecos = calloutPluginKey.getState(editor.state)?.find() ?? [];
    expect(initialDecos.some((d: any) => d.type?.attrs?.['data-callout-type'] === 'note')).toBe(true);

    // Step 0 shifts the blockquote past the end of oldState.doc; Step 1 edits NOTE -> WARNING in tr.docs[1]
    const shift = 'x'.repeat(24);
    const tr = editor.state.tr.insertText(shift, 1);
    const noteStart = tr.doc.textBetween(0, tr.doc.content.size, '\n', '\n').indexOf('NOTE');
    // Resolve exact position of 'NOTE' inside the shifted intermediate document
    let absNotePos = -1;
    tr.doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes('NOTE')) {
        absNotePos = pos + node.text.indexOf('NOTE');
        return false;
      }
    });
    expect(noteStart).toBeGreaterThan(-1);
    expect(absNotePos).toBeGreaterThan(editor.state.doc.content.size);

    tr.insertText('WARNING', absNotePos, absNotePos + 'NOTE'.length);
    editor.view.dispatch(tr);

    const nextDecos = calloutPluginKey.getState(editor.state)?.find() ?? [];
    expect(nextDecos.some((d: any) => d.type?.attrs?.['data-callout-type'] === 'warning')).toBe(true);
    expect(nextDecos.some((d: any) => d.type?.attrs?.['data-callout-type'] === 'note')).toBe(false);

    editor.destroy();
  });
});
