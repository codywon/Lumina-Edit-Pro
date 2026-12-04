import { describe, expect, it } from 'vitest';
import { composeMarkdownWithFrontmatter, parseFrontmatter } from './frontmatter';

describe('frontmatter parser and composer', () => {
  it('parses standard YAML frontmatter and trailing-space delimiters without losing metadata', () => {
    const standard = '---\ntitle: "Lumina"\ntags: [md, tauri]\n---\n\n# Body';
    const parsedStandard = parseFrontmatter(standard);
    expect(parsedStandard.frontmatter).toEqual({
      title: 'Lumina',
      tags: ['md', 'tauri'],
    });
    expect(parsedStandard.body).toBe('\n# Body');

    const withTrailingSpaces = '--- \ntitle: "Lumina"\n--- \n\n# Body';
    const parsedSpaces = parseFrontmatter(withTrailingSpaces);
    expect(parsedSpaces.frontmatter).toEqual({ title: 'Lumina' });
    expect(parsedSpaces.rawYaml).toBe('title: "Lumina"');
    expect(parsedSpaces.body).toBe('\n# Body');
  });

  it('composes clean frontmatter without trailing space and round-trips losslessly', () => {
    const composed = composeMarkdownWithFrontmatter('title: "Spec"\nauthor: "codywon"', '\n\n# Heading\n\nText');
    expect(composed.startsWith('---\ntitle: "Spec"\nauthor: "codywon"\n---\n\n')).toBe(true);
    expect(composed.startsWith('--- \n')).toBe(false);

    const reparsed = parseFrontmatter(composed);
    expect(reparsed.frontmatter).toEqual({
      title: 'Spec',
      author: 'codywon',
    });
    expect(reparsed.body).toBe('\n# Heading\n\nText');
  });

  it('returns raw body unchanged when rawYaml is null', () => {
    expect(composeMarkdownWithFrontmatter(null, '# Plain')).toBe('# Plain');
  });
});
