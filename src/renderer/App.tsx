import { useEffect, useRef, useState } from 'react';
import {
  IpcChannels,
  type AppInitEvent,
  type Block,
  type FileReadResponse,
  type TranslateDoneEvent,
  type TranslateErrorEvent
} from '@shared/ipc-types';
import { TranslationView, type BlockState } from './components/TranslationView';

const DOC_ID = 'main';

export function App(): JSX.Element {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [states, setStates] = useState<Record<string, BlockState>>({});
  const [topError, setTopError] = useState<string | null>(null);
  const initStarted = useRef(false);

  // 1. Listen for app:init from main, then kick off load + translate.
  useEffect(() => {
    const offInit = window.docvi.on(IpcChannels.appInit, (_evt, payload) => {
      const init = payload as AppInitEvent;
      if (init.testFilePath) {
        setFilePath(init.testFilePath);
      } else {
        setTopError('TEST_FILE chưa được cấu hình trong .env');
      }
    });
    return offInit;
  }, []);

  // 2. Listen for translation events globally.
  useEffect(() => {
    const offDone = window.docvi.on(IpcChannels.translateDone, (_evt, payload) => {
      const e = payload as TranslateDoneEvent;
      if (e.docId !== DOC_ID) return;
      setStates((prev) => ({
        ...prev,
        [e.blockId]: {
          status: 'done',
          translatedText: e.fullText,
          fromCache: e.fromCache
        }
      }));
    });
    const offErr = window.docvi.on(IpcChannels.translateError, (_evt, payload) => {
      const e = payload as TranslateErrorEvent;
      if (e.docId !== DOC_ID) return;
      setStates((prev) => ({
        ...prev,
        [e.blockId]: { status: 'error', errorMessage: e.message }
      }));
    });
    return () => {
      offDone();
      offErr();
    };
  }, []);

  // 3. Once filePath is known, read + translate.
  useEffect(() => {
    if (!filePath || initStarted.current) return;
    initStarted.current = true;
    void (async () => {
      try {
        const res = await window.docvi.invoke<FileReadResponse>(IpcChannels.fileRead, {
          path: filePath
        });
        setBlocks(res.blocks);

        const initial: Record<string, BlockState> = {};
        for (const b of res.blocks) {
          initial[b.id] = {
            status: b.translatable ? 'loading' : 'passthrough'
          };
        }
        setStates(initial);

        await window.docvi.invoke(IpcChannels.translateDocument, {
          docId: DOC_ID,
          blocks: res.blocks,
          targetLang: 'vi'
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setTopError(message);
      }
    })();
  }, [filePath]);

  if (topError) {
    return (
      <div className="app">
        <div className="error-banner">
          <strong>Lỗi:</strong> {topError}
        </div>
      </div>
    );
  }

  if (!filePath || blocks.length === 0) {
    return (
      <div className="app">
        <p className="loading">Đang tải...</p>
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <span className="filepath">{filePath}</span>
      </header>
      <main className="content">
        <TranslationView blocks={blocks} states={states} />
      </main>
    </div>
  );
}
