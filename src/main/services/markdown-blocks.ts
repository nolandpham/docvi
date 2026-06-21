import { createHash } from 'node:crypto';
import MarkdownIt from 'markdown-it';
import type { Block, BlockKind } from '@shared/ipc-types';

const md = new MarkdownIt({ html: false, linkify: false, breaks: false });

type Token = ReturnType<typeof md.parse>[number];

function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

function makeBlock(kind: BlockKind, text: string, extra: Partial<Block> = {}): Block {
  const trimmed = text.trim();
  return {
    id: sha256Hex(trimmed),
    kind,
    text: trimmed,
    translatable: kind !== 'code' && kind !== 'mermaid' && kind !== 'passthrough',
    ...extra
  };
}

function inlineText(token: Token | undefined): string {
  if (!token) return '';
  if (token.type !== 'inline') return token.content;
  return token.content;
}

export function parseMarkdownToBlocks(source: string): Block[] {
  const tokens = md.parse(source, {});
  const blocks: Block[] = [];

  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (!t) {
      i += 1;
      continue;
    }

    if (t.type === 'heading_open') {
      const inline = tokens[i + 1];
      const level = Number(t.tag.slice(1));
      blocks.push(makeBlock('heading', inlineText(inline), { level }));
      i += 3;
      continue;
    }

    if (t.type === 'paragraph_open') {
      const inline = tokens[i + 1];
      blocks.push(makeBlock('paragraph', inlineText(inline)));
      i += 3;
      continue;
    }

    if (t.type === 'fence') {
      const info = (t.info ?? '').trim().toLowerCase();
      if (info === 'mermaid') {
        blocks.push(makeBlock('mermaid', t.content, { lang: 'mermaid' }));
      } else {
        blocks.push(makeBlock('code', t.content, { lang: info || undefined }));
      }
      i += 1;
      continue;
    }

    if (t.type === 'code_block') {
      blocks.push(makeBlock('code', t.content));
      i += 1;
      continue;
    }

    if (t.type === 'hr') {
      blocks.push(makeBlock('passthrough', '---'));
      i += 1;
      continue;
    }

    if (t.type === 'bullet_list_open' || t.type === 'ordered_list_open') {
      const listEnd = t.type === 'bullet_list_open' ? 'bullet_list_close' : 'ordered_list_close';
      i += 1;
      while (i < tokens.length && tokens[i]?.type !== listEnd) {
        const cur = tokens[i];
        if (cur?.type === 'list_item_open') {
          const itemEnd = 'list_item_close';
          let j = i + 1;
          const texts: string[] = [];
          while (j < tokens.length && tokens[j]?.type !== itemEnd) {
            const inner = tokens[j];
            if (inner?.type === 'inline') {
              texts.push(inner.content);
            }
            j += 1;
          }
          blocks.push(makeBlock('list_item', texts.join('\n')));
          i = j + 1;
          continue;
        }
        i += 1;
      }
      i += 1;
      continue;
    }

    i += 1;
  }

  return blocks;
}
