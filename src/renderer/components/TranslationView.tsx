import type { Block } from '@shared/ipc-types';

export type BlockStatus = 'pending' | 'loading' | 'done' | 'error' | 'passthrough';

export interface BlockState {
  status: BlockStatus;
  translatedText?: string;
  fromCache?: boolean;
  errorMessage?: string;
}

interface TranslationViewProps {
  blocks: Block[];
  states: Record<string, BlockState>;
}

function statusBadge(state: BlockState | undefined): { label: string; className: string } {
  if (!state || state.status === 'pending') return { label: '…', className: 'badge badge-pending' };
  if (state.status === 'loading') return { label: 'đang dịch', className: 'badge badge-loading' };
  if (state.status === 'done') {
    return {
      label: state.fromCache ? 'cache' : 'dịch xong',
      className: state.fromCache ? 'badge badge-cache' : 'badge badge-fresh'
    };
  }
  if (state.status === 'passthrough') return { label: 'passthrough', className: 'badge badge-pass' };
  return { label: 'lỗi', className: 'badge badge-error' };
}

function renderSource(block: Block): string {
  if (block.kind === 'code') return '```' + (block.lang ?? '') + '\n' + block.text + '\n```';
  if (block.kind === 'mermaid') return '```mermaid\n' + block.text + '\n```';
  if (block.kind === 'heading') return '#'.repeat(block.level ?? 1) + ' ' + block.text;
  if (block.kind === 'list_item') return '- ' + block.text;
  return block.text;
}

export function TranslationView({ blocks, states }: TranslationViewProps): JSX.Element {
  return (
    <div className="translation-view">
      {blocks.map((block, idx) => {
        const state = states[block.id];
        const badge = statusBadge(state);
        return (
          <div className="block-row" key={`${idx}-${block.id}`}>
            <div className="block source">
              <pre>{renderSource(block)}</pre>
            </div>
            <div className="block translation">
              <span className={badge.className}>{badge.label}</span>
              {state?.status === 'error' && (
                <pre className="error-text">{state.errorMessage}</pre>
              )}
              {state?.status === 'done' && state.translatedText && (
                <pre>{state.translatedText}</pre>
              )}
              {state?.status === 'passthrough' && <pre className="dim">{block.text}</pre>}
              {(!state || state.status === 'pending' || state.status === 'loading') && (
                <pre className="dim">…</pre>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
