import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';
import {
  FileReadRequest,
  FileReadResponse,
  IpcChannels,
  TranslateDocumentRequest,
  TranslateDocumentResponse
} from '@shared/ipc-types';

type Handler<TReq, TRes> = (req: TReq, event: IpcMainInvokeEvent) => Promise<TRes>;

function register<TReq, TRes>(
  channel: string,
  schema: z.ZodType<TReq>,
  handler: Handler<TReq, TRes>
): void {
  ipcMain.handle(channel, async (event, raw) => {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(`IPC ${channel} invalid payload: ${parsed.error.message}`);
    }
    return handler(parsed.data, event);
  });
}

export interface HandlerDeps {
  readFile: (req: FileReadRequest) => Promise<FileReadResponse>;
  translateDocument: (
    req: TranslateDocumentRequest,
    event: IpcMainInvokeEvent
  ) => Promise<TranslateDocumentResponse>;
}

export function registerIpcHandlers(deps: HandlerDeps): void {
  register(IpcChannels.fileRead, FileReadRequest, deps.readFile);
  register(IpcChannels.translateDocument, TranslateDocumentRequest, (req, event) =>
    deps.translateDocument(req, event)
  );
}
