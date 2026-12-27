import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";
import { refreshSourceData, resolveSourceInput } from "@/lib/sources";
import { deviceStorage } from "./deviceStorage";
import { activeToken, useAppStore } from "./useAppStore";
import type { Source } from "./types";

interface SourceState {
  sources: Source[];
  /** Fetches a source by URL or GitHub repo and saves it with its apps. */
  addSource: (input: string) => Promise<Source>;
  removeSource: (id: string) => void;
  /** Fetches the source's repo.json again and updates its cached apps. */
  refreshSource: (id: string) => Promise<Source>;
}

/**
 * Sources live in their own persisted store, saved through the same deviceStorage
 * (SQLite on iOS/Android, browser storage on web) as the main app store.
 */
const sourceStorage: PersistStorage<SourceState> = {
  async getItem(name): Promise<StorageValue<SourceState> | null> {
    const raw = await deviceStorage.getItem(name);
    if (raw === null) return null;
    const saved: unknown = JSON.parse(raw);
    if (!saved || typeof saved !== "object" || !("state" in saved)) return null;
    return saved as StorageValue<SourceState>;
  },
  setItem(name, value) {
    return deviceStorage.setItem(name, JSON.stringify(value));
  },
  removeItem(name) {
    return deviceStorage.removeItem(name);
  },
};

export const useSourceStore = create<SourceState>()(
  persist(
    (set, get) => ({
      sources: [],
      addSource: async (input) => {
        const token = activeToken(useAppStore.getState()) || undefined;
        const source = await resolveSourceInput(input, token);
        const dup = get().sources.find(
          (s) =>
            s.id === source.id ||
            s.jsonURL.toLowerCase() === source.jsonURL.toLowerCase() ||
            (!!source.repo && !!s.repo && s.repo.toLowerCase() === source.repo.toLowerCase()),
        );
        if (dup) throw new Error(`This source is already added (${dup.name}).`);
        set((s) => ({ sources: [source, ...s.sources] }));
        return source;
      },
      removeSource: (id) => set((s) => ({ sources: s.sources.filter((x) => x.id !== id) })),
      refreshSource: async (id) => {
        const existing = get().sources.find((x) => x.id === id);
        if (!existing) throw new Error("This source is no longer in your list.");
        const token = activeToken(useAppStore.getState()) || undefined;
        const updated = await refreshSourceData(existing, token);
        set((s) => ({ sources: s.sources.map((x) => (x.id === id ? updated : x)) }));
        return updated;
      },
    }),
    {
      name: "sources-storage",
      storage: sourceStorage,
      partialize: (s) => ({ sources: s.sources }) as SourceState,
    },
  ),
);
