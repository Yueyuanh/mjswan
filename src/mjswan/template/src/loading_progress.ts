export const STARTUP_STEPS = ['Reading catalog', 'Starting engine', 'Downloading assets',
  'Building robot', 'Preparing appearance', 'Preparing controls', 'Preparing actions'] as const;

export interface DownloadUpdate {
  id: object;
  name: string;
  loaded: number;
  done: boolean;
}

export interface LoadingSnapshot {
  completed: number;
  total: number;
  message: string;
  downloaded: number;
  files: number;
  active: number;
  file: string | null;
}

export class LoadingProgress {
  private snapshot: LoadingSnapshot = { completed: 0, total: STARTUP_STEPS.length,
    message: STARTUP_STEPS[0], downloaded: 0, files: 0, active: 0, file: null };
  private pending = new Map<object, DownloadUpdate>();
  private downloaded = 0;
  private files = 0;
  private lastPublish = 0;
  private listeners = new Set<() => void>();

  getSnapshot = (): LoadingSnapshot => this.snapshot;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  stage = (completed: number, message: string): void => {
    this.snapshot = { ...this.snapshot, completed: Math.max(this.snapshot.completed, completed), message };
    this.publish();
  };

  download = (update: DownloadUpdate): void => {
    if (update.done) {
      this.pending.delete(update.id);
      this.downloaded += update.loaded;
      this.files++;
    } else this.pending.set(update.id, update);
    const now = performance.now();
    if (!update.done && now - this.lastPublish < 100) return;
    this.lastPublish = now;
    this.snapshot = { ...this.snapshot, downloaded: this.downloaded +
      [...this.pending.values()].reduce((sum, file) => sum + file.loaded, 0),
    files: this.files, active: this.pending.size, file: update.done ? this.pending.values().next().value?.name ?? null : update.name };
    this.publish();
  };

  private publish(): void { for (const listener of this.listeners) listener(); }
}

/** Count decoded stream bytes, since compressed Content-Length uses different units. */
export async function fetchWithProgress(url: string, report?: (update: DownloadUpdate) => void,
  init?: RequestInit): Promise<ArrayBuffer> {
  const response = await fetch(url, init);
  if (!response.ok) throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  if (!report || !response.body) return response.arrayBuffer();
  const id = {}, name = new URL(url, location.href).pathname.split('/').pop() ?? url;
  let loaded = 0;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  report({ id, name, loaded, done: false });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.byteLength;
      chunks.push(value);
      report({ id, name, loaded, done: false });
    }
    const bytes = new Uint8Array(loaded);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes.buffer;
  } finally {
    chunks.length = 0;
    reader.releaseLock();
    report({ id, name, loaded, done: true });
  }
}
