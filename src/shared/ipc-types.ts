import { z } from 'zod';

export const BlockKind = z.enum(['heading', 'paragraph', 'list_item', 'code', 'mermaid', 'passthrough']);
export type BlockKind = z.infer<typeof BlockKind>;

export const Block = z.object({
  id: z.string(),
  kind: BlockKind,
  text: z.string(),
  lang: z.string().optional(),
  level: z.number().optional(),
  translatable: z.boolean()
});
export type Block = z.infer<typeof Block>;

export const FileReadRequest = z.object({ path: z.string().min(1) });
export type FileReadRequest = z.infer<typeof FileReadRequest>;

export const FileReadResponse = z.object({
  path: z.string(),
  content: z.string(),
  blocks: z.array(Block)
});
export type FileReadResponse = z.infer<typeof FileReadResponse>;

export const TranslateDocumentRequest = z.object({
  docId: z.string(),
  blocks: z.array(Block),
  targetLang: z.string()
});
export type TranslateDocumentRequest = z.infer<typeof TranslateDocumentRequest>;

export const TranslateDocumentResponse = z.object({ ok: z.literal(true) });
export type TranslateDocumentResponse = z.infer<typeof TranslateDocumentResponse>;

export const TranslateDoneEvent = z.object({
  docId: z.string(),
  blockId: z.string(),
  fullText: z.string(),
  fromCache: z.boolean()
});
export type TranslateDoneEvent = z.infer<typeof TranslateDoneEvent>;

export const TranslateErrorEvent = z.object({
  docId: z.string(),
  blockId: z.string(),
  message: z.string()
});
export type TranslateErrorEvent = z.infer<typeof TranslateErrorEvent>;

export const AppInitEvent = z.object({
  testFilePath: z.string().nullable()
});
export type AppInitEvent = z.infer<typeof AppInitEvent>;

export const IpcChannels = {
  fileRead: 'file:read',
  translateDocument: 'translate:document',
  translateDone: 'translate:done',
  translateError: 'translate:error',
  appInit: 'app:init'
} as const;

export type IpcInvokeMap = {
  [IpcChannels.fileRead]: { request: FileReadRequest; response: FileReadResponse };
  [IpcChannels.translateDocument]: {
    request: TranslateDocumentRequest;
    response: TranslateDocumentResponse;
  };
};

export type IpcEventMap = {
  [IpcChannels.translateDone]: TranslateDoneEvent;
  [IpcChannels.translateError]: TranslateErrorEvent;
  [IpcChannels.appInit]: AppInitEvent;
};
