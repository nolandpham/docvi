import { describe, expect, it } from 'vitest';
import { parseMarkdownToBlocks } from '@main/services/markdown-blocks';

describe('parseMarkdownToBlocks', () => {
  it('parses a single heading into one translatable block', () => {
    const blocks = parseMarkdownToBlocks('# Installation\n');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'heading',
      text: 'Installation',
      level: 1,
      translatable: true
    });
  });

  it('parses a paragraph as translatable', () => {
    const blocks = parseMarkdownToBlocks('The quick brown fox.\n');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'paragraph',
      text: 'The quick brown fox.',
      translatable: true
    });
  });

  it('treats code fence as passthrough, not translatable', () => {
    const md = '```bash\nnpm install\n```\n';
    const blocks = parseMarkdownToBlocks(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'code',
      lang: 'bash',
      translatable: false
    });
    expect(blocks[0]?.text).toContain('npm install');
  });

  it('treats mermaid fence as passthrough, not translatable', () => {
    const md = '```mermaid\ngraph TD; A-->B;\n```\n';
    const blocks = parseMarkdownToBlocks(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      kind: 'mermaid',
      translatable: false
    });
  });

  it('parses heading + paragraph + code in document order', () => {
    const md = '# Title\n\nSome intro.\n\n```js\nconst x = 1;\n```\n';
    const blocks = parseMarkdownToBlocks(md);
    expect(blocks.map((b) => b.kind)).toEqual(['heading', 'paragraph', 'code']);
  });

  it('flattens a bulleted list into per-item blocks', () => {
    const md = '- alpha\n- beta\n- gamma\n';
    const blocks = parseMarkdownToBlocks(md);
    expect(blocks).toHaveLength(3);
    expect(blocks.every((b) => b.kind === 'list_item' && b.translatable)).toBe(true);
    expect(blocks.map((b) => b.text)).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('gives two paragraphs with identical text the same id (sha256-derived)', () => {
    const md = 'Repeat me.\n\nRepeat me.\n';
    const blocks = parseMarkdownToBlocks(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.id).toBe(blocks[1]?.id);
  });

  it('produces hex-encoded sha256 ids', () => {
    const blocks = parseMarkdownToBlocks('Hello.\n');
    expect(blocks[0]?.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it('skips horizontal rules (passthrough, not translatable)', () => {
    const md = 'before\n\n---\n\nafter\n';
    const blocks = parseMarkdownToBlocks(md);
    const kinds = blocks.map((b) => b.kind);
    expect(kinds).toContain('passthrough');
    const hr = blocks.find((b) => b.kind === 'passthrough');
    expect(hr?.translatable).toBe(false);
  });
});
