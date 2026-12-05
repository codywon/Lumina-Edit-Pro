// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { normalizeCjkEmphasis } from './pangu';
import { SafeMarkdown } from './safeMarkdownExtension';

describe('SafeMarkdown blockquote serialization round-trip', () => {
  const cases = [
    [
      '# 标题',
      '',
      '> **文档状态**：草案 v1.0（供边缘端与智慧养老 SaaS 后端团队联调评审）  ',
      '> **适用范围**：养老机构本地边缘主机',
    ].join('\n'),
    ['# 标题', '', '> 第一段', '>', '> **第二段**：内容'].join('\n'),
    ['> 第一行  ', '> **适用范围**：**重点**内容'].join('\n'),
    ['> 第一行  ', '> *斜体*与**加粗**'].join('\n'),
    ['> > 第一行  ', '> > **第二行**：内容'].join('\n'),
    ['- 列表项', '', '  > 第一行  ', '  > **第二行**：内容'].join('\n'),
  ];

  it.each(cases)('preserves blockquote bold and italic without **** or escaped \\* on round-trip: %s', (raw) => {
    const editor = new Editor({
      extensions: [StarterKit, SafeMarkdown],
      content: normalizeCjkEmphasis(raw),
    });

    const md1 = (editor.storage as any).markdown.getMarkdown() as string;
    expect(md1).not.toContain('****');
    expect(md1).not.toContain('\\*');

    editor.commands.setContent(normalizeCjkEmphasis(md1));
    const md2 = (editor.storage as any).markdown.getMarkdown() as string;

    expect(md2).toBe(md1);
    expect(md2).not.toContain('****');
    expect(md2).not.toContain('\\*');
    expect(editor.getHTML()).toContain('<strong>');

    editor.destroy();
  });
});
