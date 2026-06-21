import { useEffect, useRef, useState } from 'react';
import { Group, Panel, Separator, type PanelImperativeHandle } from 'react-resizable-panels';
import { FolderOpen, BookOpen } from 'lucide-react';
import {
  IpcChannels,
  type AppInitEvent,
  type Block,
  type FileReadResponse,
  type TranslateDoneEvent,
  type TranslateErrorEvent
} from '@shared/ipc-types';
import { TranslationView, type BlockState } from './components/TranslationView';
import { EmptyState } from './components/EmptyState';

const DOC_ID = 'main';

export function App(): JSX.Element {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [states, setStates] = useState<Record<string, BlockState>>({});
  const [topError, setTopError] = useState<string | null>(null);
  const [historyCollapsed, setHistoryCollapsed] = useState(true);
  const initStarted = useRef(false);
  const historyPanelRef = useRef<PanelImperativeHandle | null>(null);

  const expandHistory = (): void => {
    historyPanelRef.current?.expand();
  };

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

  return (
    <div className="app">
      <header className="topbar">
        <span className="filepath">{filePath || 'docvi'}</span>
      </header>
      <div className="content">
        <Group orientation="horizontal">
          {/* Sidebar */}
          <Panel defaultSize={280} minSize={200} maxSize={480}>
            <div className="panel sidebar-panel">
              <EmptyState
                icon={FolderOpen}
                title="Chưa có folder trong workspace"
                cta="+ Thêm folder"
                ctaDisabled={true}
              />
            </div>
          </Panel>

          <Separator className="splitter" />

          {/* Content area */}
          <Panel minSize={480}>
            <div className="panel content-panel">
              {!filePath || blocks.length === 0 ? (
                <p className="loading">Đang tải...</p>
              ) : (
                <TranslationView blocks={blocks} states={states} />
              )}
            </div>
          </Panel>

          <Separator className="splitter" />

          {/* History panel — collapsed by default */}
          <Panel
            panelRef={historyPanelRef}
            defaultSize={0}
            minSize={240}
            maxSize={480}
            collapsible
            collapsedSize={0}
            onResize={(size) => {
              setHistoryCollapsed(size.asPercentage === 0);
            }}
          >
            <div className="panel history-panel">
              <EmptyState
                icon={BookOpen}
                title="Chưa có lịch sử dịch"
                cta="Mở Quick Translate ↗"
                ctaDisabled={true}
              />
            </div>
          </Panel>
        </Group>

        {historyCollapsed && (
          <div className="history-collapsed-bar" onClick={expandHistory} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expandHistory(); } }} role="button" tabIndex={0} aria-label="Mở lịch sử dịch">
            <BookOpen size={18} />
          </div>
        )}
      </div>
    </div>
  );
}
