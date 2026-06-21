import { describe, expect, it, vi } from 'vitest';
import {
  TranslationOrchestrator,
  type EmitDone,
  type EmitError
} from '@main/services/translation';
import type { Block } from '@shared/ipc-types';
import type { TranslationProvider } from '@main/services/providers/types';

function mkBlock(id: string, text: string, kind: Block['kind'] = 'paragraph'): Block {
  const translatable = kind !== 'code' && kind !== 'mermaid' && kind !== 'passthrough';
  return { id, kind, text, translatable };
}

function fakeProvider(impl: (text: string) => Promise<string> | string): TranslationProvider {
  return {
    id: 'fake',
    modelId: 'fake-model',
    translate: vi.fn(async (text: string) => impl(text))
  };
}

function collect() {
  const done: Parameters<EmitDone>[0][] = [];
  const errors: Parameters<EmitError>[0][] = [];
  return {
    done,
    errors,
    emitDone: ((evt) => done.push(evt)) as EmitDone,
    emitError: ((evt) => errors.push(evt)) as EmitError
  };
}

describe('TranslationOrchestrator', () => {
  it('translates each translatable block via provider', async () => {
    const orch = new TranslationOrchestrator();
    const provider = fakeProvider((t) => `VI:${t}`);
    const blocks: Block[] = [
      mkBlock('a', 'Hello'),
      mkBlock('b', 'World')
    ];
    const { done, errors, emitDone, emitError } = collect();
    await orch.translateDocument('doc1', blocks, 'vi', provider, emitDone, emitError);
    expect(errors).toEqual([]);
    expect(done.map((d) => d.fullText).sort()).toEqual(['VI:Hello', 'VI:World']);
    expect(done.every((d) => d.fromCache === false)).toBe(true);
  });

  it('skips passthrough blocks (code, mermaid) — emits done with original text, no provider call', async () => {
    const orch = new TranslationOrchestrator();
    const provider = fakeProvider((t) => `VI:${t}`);
    const blocks: Block[] = [
      mkBlock('p', 'Hello'),
      mkBlock('c', 'npm install', 'code'),
      mkBlock('m', 'graph TD', 'mermaid')
    ];
    const { done, emitDone, emitError } = collect();
    await orch.translateDocument('doc', blocks, 'vi', provider, emitDone, emitError);
    expect(provider.translate).toHaveBeenCalledTimes(1);
    const cBlock = done.find((d) => d.blockId === 'c');
    expect(cBlock?.fullText).toBe('npm install');
    const mBlock = done.find((d) => d.blockId === 'm');
    expect(mBlock?.fullText).toBe('graph TD');
  });

  it('serves cache hits on second run for same text+lang+model', async () => {
    const orch = new TranslationOrchestrator();
    const provider = fakeProvider((t) => `VI:${t}`);
    const blocks: Block[] = [mkBlock('a', 'Hello'), mkBlock('b', 'World')];

    const first = collect();
    await orch.translateDocument('doc', blocks, 'vi', provider, first.emitDone, first.emitError);
    expect(first.done.every((d) => d.fromCache === false)).toBe(true);
    expect(provider.translate).toHaveBeenCalledTimes(2);

    const second = collect();
    await orch.translateDocument('doc2', blocks, 'vi', provider, second.emitDone, second.emitError);
    expect(provider.translate).toHaveBeenCalledTimes(2);
    expect(second.done.every((d) => d.fromCache === true)).toBe(true);
  });

  it('emits translate:error for failing block, other blocks still complete', async () => {
    const orch = new TranslationOrchestrator();
    const provider = fakeProvider((t) => {
      if (t === 'BAD') throw new Error('boom');
      return `VI:${t}`;
    });
    const blocks: Block[] = [
      mkBlock('a', 'Hello'),
      mkBlock('x', 'BAD'),
      mkBlock('b', 'World')
    ];
    const { done, errors, emitDone, emitError } = collect();
    await orch.translateDocument('doc', blocks, 'vi', provider, emitDone, emitError);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.blockId).toBe('x');
    expect(errors[0]?.message).toContain('boom');
    expect(done.map((d) => d.blockId).sort()).toEqual(['a', 'b']);
  });

  it('does not cache failed translations', async () => {
    const orch = new TranslationOrchestrator();
    let attempts = 0;
    const provider = fakeProvider((t) => {
      attempts += 1;
      if (attempts === 1) throw new Error('first try fails');
      return `VI:${t}`;
    });
    const blocks: Block[] = [mkBlock('a', 'Hello')];

    const first = collect();
    await orch.translateDocument('doc', blocks, 'vi', provider, first.emitDone, first.emitError);
    expect(first.errors).toHaveLength(1);

    const second = collect();
    await orch.translateDocument('doc', blocks, 'vi', provider, second.emitDone, second.emitError);
    expect(second.done).toHaveLength(1);
    expect(second.done[0]?.fromCache).toBe(false);
    expect(attempts).toBe(2);
  });

  it('honors concurrency limit (max 3 in flight)', async () => {
    const orch = new TranslationOrchestrator({ concurrency: 3 });
    let inFlight = 0;
    let peak = 0;
    const provider = fakeProvider(async (t) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight -= 1;
      return `VI:${t}`;
    });
    const blocks: Block[] = Array.from({ length: 8 }, (_, i) => mkBlock(`b${i}`, `t${i}`));
    const { done, emitDone, emitError } = collect();
    await orch.translateDocument('doc', blocks, 'vi', provider, emitDone, emitError);
    expect(done).toHaveLength(8);
    expect(peak).toBeLessThanOrEqual(3);
  });
});
