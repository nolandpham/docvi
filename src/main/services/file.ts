import { readFile as fsReadFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { FileReadRequest, FileReadResponse } from '@shared/ipc-types';
import { parseMarkdownToBlocks } from './markdown-blocks';

export async function readMarkdownFile(req: FileReadRequest): Promise<FileReadResponse> {
  const absPath = resolve(req.path);
  const content = await fsReadFile(absPath, 'utf-8');
  const blocks = parseMarkdownToBlocks(content);
  return { path: absPath, content, blocks };
}
