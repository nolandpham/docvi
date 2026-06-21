import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

const api = {
  invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
    return ipcRenderer.invoke(channel, payload);
  },
  on(channel: string, listener: (event: IpcRendererEvent, ...args: unknown[]) => void): () => void {
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
};

contextBridge.exposeInMainWorld('docvi', api);

export type DocviApi = typeof api;
