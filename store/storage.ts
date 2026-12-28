import { create } from 'zustand';
import type { PersistStorage, StorageValue } from 'zustand/middleware';
import { addLog } from '@/lib/activity-log';
import { deviceStorage } from './deviceStorage';

export interface StorageStatus {
  /** 'loading' until the saved data has been read, 'error' when it could not be read. */
  phase: 'loading' | 'ready' | 'error';
  saving: boolean;
  /** The latest changes are on screen but not on the device. */
  saveFailed: boolean;
}

/**
 * Loading and save status of the saved store, for spinners, error text and Retry buttons.
 *
 * It serves the app's one saved store, useAppStore: add data there instead of
 * creating a second saved store, which would report into the same status.
 *
 * This store is separate from useAppStore and is never saved. Keep status here:
 * persist saves after every update of the store it wraps, fields left out of
 * `partialize` included. A status written to the saved store while it saves starts
 * another save, which writes the status again, and the app freezes.
 */
export const useStorageStatus = create<StorageStatus>()(() => ({
  phase: 'loading',
  saving: false,
  saveFailed: false,
}));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The `storage` option of persist(): saves on the device and reports to useStorageStatus.
 * SQLite on iOS and Android, the browser's storage on web (store/deviceStorage.ts).
 */
export function appStorage<S>(): PersistStorage<S> {
  interface SaveJob {
    name: string;
    value: StorageValue<S>;
    waiters: (() => void)[];
  }

  // All writes run one after another. Only the newest value waits to be written: a value
  // that a newer one replaces is never turned into text or written, so a long scan does
  // not keep one copy of the whole store for every change in memory.
  let chain: Promise<void> = Promise.resolve();
  let pending: SaveJob | null = null;
  let scheduled = false;

  const flush = async (): Promise<void> => {
    scheduled = false;
    const job = pending;
    pending = null;
    if (!job) {
      useStorageStatus.setState({ saving: false });
      return;
    }
    let serialized: string;
    try {
      serialized = JSON.stringify(job.value);
    } catch (error) {
      console.warn('Could not save app data', error);
      addLog('error', `Could not save app data: ${error instanceof Error ? error.message : 'unknown error'}`);
      useStorageStatus.setState({ saveFailed: true });
      job.waiters.forEach((done) => done());
      if (!pending) useStorageStatus.setState({ saving: false });
      return;
    }
    try {
      await deviceStorage.setItem(job.name, serialized);
      useStorageStatus.setState({ saveFailed: false });
    } catch (error) {
      console.warn('Could not save app data', error);
      addLog('error', `Could not save app data: ${error instanceof Error ? error.message : 'unknown error'}`);
      useStorageStatus.setState({ saveFailed: true });
    }
    job.waiters.forEach((done) => done());
    if (!pending) useStorageStatus.setState({ saving: false });
  };

  const schedule = (): void => {
    if (scheduled) return;
    scheduled = true;
    chain = chain.then(flush);
  };

  return {
    async getItem(name) {
      const raw = await deviceStorage.getItem(name);
      // Nothing saved yet is a normal first launch.
      if (raw === null) return null;
      const saved: unknown = JSON.parse(raw);
      if (!isRecord(saved) || !isRecord(saved.state)) {
        throw new Error('Saved data has an unsupported format.');
      }
      return saved as unknown as StorageValue<S>;
    },
    setItem(name, value) {
      // Data that has not been read is still on the device: never save over it.
      // This also skips persist's own save after a migration; the next change saves it.
      if (useStorageStatus.getState().phase !== 'ready') return chain;
      const result = new Promise<void>((resolve) => {
        if (pending) {
          pending.name = name;
          pending.value = value;
          pending.waiters.push(resolve);
        } else {
          pending = { name, value, waiters: [resolve] };
        }
      });
      useStorageStatus.setState({ saving: true });
      schedule();
      return result;
    },
    removeItem(name) {
      // After the saves already asked for, or one of them would bring the data back.
      const removed = chain.then(() => deviceStorage.removeItem(name));
      chain = removed.catch(() => {
        // The caller gets the failure. Later saves must still run.
      });
      return removed;
    },
  };
}

/** The `onRehydrateStorage` option of persist(): follows the load in useStorageStatus. */
export function trackLoading<S>(): (state?: S, error?: unknown) => void {
  useStorageStatus.setState({ phase: 'loading' });
  return (_state, error) => {
    if (error) {
      // persist caught a read, parse or merge error. The saved data is untouched.
      console.warn('Could not load saved app data', error);
      useStorageStatus.setState({ phase: 'error' });
    } else {
      useStorageStatus.setState({ phase: 'ready' });
    }
  };
}
