import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithProgress, LoadingProgress, type DownloadUpdate } from './loading_progress';

afterEach(() => vi.unstubAllGlobals());

describe('startup progress', () => {
  it('keeps completed stages steady while parallel downloads finish', () => {
    const progress = new LoadingProgress();
    const a = {}, b = {};
    progress.stage(3, 'Building robot');
    progress.stage(2, 'Preparing assets');
    progress.download({ id: a, name: 'scene', loaded: 10, done: false });
    progress.download({ id: b, name: 'policy', loaded: 20, done: true });
    expect(progress.getSnapshot()).toMatchObject({ completed: 3, downloaded: 30, files: 1, active: 1 });
    progress.download({ id: a, name: 'scene', loaded: 30, done: true });
    expect(progress.getSnapshot()).toMatchObject({ downloaded: 50, files: 2, active: 0, file: null });
  });

  it('counts decoded bytes without using a compressed response length as a total', async () => {
    vi.stubGlobal('location', { href: 'https://example.test/' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(20), {
      headers: { 'Content-Length': '5', 'Content-Encoding': 'gzip' },
    })));
    const updates: DownloadUpdate[] = [];
    const bytes = await fetchWithProgress('/scene.mjz', update => updates.push(update));
    expect(bytes.byteLength).toBe(20);
    expect(updates[updates.length - 1]).toMatchObject({ name: 'scene.mjz', loaded: 20, done: true });
  });

  it('clears active downloads after a stream failure', async () => {
    vi.stubGlobal('location', { href: 'https://example.test/' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new ReadableStream({
      pull(controller) { controller.error(new Error('connection lost')); },
    }))));
    const progress = new LoadingProgress();
    await expect(fetchWithProgress('/scene.mjz', progress.download)).rejects.toThrow('connection lost');
    expect(progress.getSnapshot().active).toBe(0);
  });
});
