import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";
import { mergeSourceTracking } from "@/lib/source-cards";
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
  /** Fetches every saved source again and rebuilds its cards. */
  refreshAllSources: () => Promise<{ refreshed: number; failed: number }>;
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
        // Source apps also become cards in the main catalog (Apps tab, top cards, search).
        applySourceToCatalog(source, true);
        return source;
      },
      removeSource: (id) => {
        useAppStore.getState().clearSourceCards(id);
        set((s) => ({ sources: s.sources.filter((x) => x.id !== id) }));
      },
      refreshSource: async (id) => {
        const existing = get().sources.find((x) => x.id === id);
        if (!existing) throw new Error("This source is no longer in your list.");
        const token = activeToken(useAppStore.getState()) || undefined;
        const updated = await refreshSourceData(existing, token);
        set((s) => ({ sources: s.sources.map((x) => (x.id === id ? updated : x)) }));
        applySourceToCatalog(updated, false);
        return updated;
      },
      refreshAllSources: async () => {
        const ids = get().sources.map((x) => x.id);
        const results = await Promise.allSettled(ids.map((id) => get().refreshSource(id)));
        const failed = results.filter((r) => r.status === "rejected").length;
        results.forEach((r, i) => {
          if (r.status === "rejected") console.warn("Source refresh failed", ids[i], r.reason);
        });
        return { refreshed: results.length - failed, failed };
      },
    }),
    {
      name: "sources-storage",
      storage: sourceStorage,
      partialize: (s) => ({ sources: s.sources }) as SourceState,
    },
  ),
);

/** Fetches every saved source again and rebuilds its cards. */
export const refreshAllSources = () => useSourceStore.getState().refreshAllSources();

/** Sources older than this are refreshed by the app on its own. */
export const SOURCE_AUTO_REFRESH_MS = 24 * 60 * 60 * 1000;

/** Fetches only sources that have not refreshed within the age limit. */
export const refreshStaleSources = async (maxAgeMs = SOURCE_AUTO_REFRESH_MS): Promise<{ refreshed: number; failed: number }> => {
  const now = Date.now();
  const ids = useSourceStore
    .getState()
    .sources.filter((s) => {
      const at = Date.parse(s.lastRefreshedAt);
      return Number.isNaN(at) || now - at >= maxAgeMs;
    })
    .map((s) => s.id);
  if (ids.length === 0) return { refreshed: 0, failed: 0 };
  const results = await Promise.allSettled(ids.map((id) => useSourceStore.getState().refreshSource(id)));
  const failed = results.filter((r) => r.status === "rejected").length;
  results.forEach((r, i) => {
    if (r.status === "rejected") console.warn("Auto source refresh failed", ids[i], r.reason);
  });
  return { refreshed: results.length - failed, failed };
};

/** Rebuilds one source's catalog cards and tracked versions in the main store. */
const applySourceToCatalog = (source: Source, addMissingTracking: boolean): void => {
  const appStore = useAppStore.getState();
  appStore.setSourceCards(source);
  const after = useAppStore.getState();
  const tracked = mergeSourceTracking(after.tracked, after.apps, after.releases, source.id, source.lastRefreshedAt, addMissingTracking);
  if (tracked !== after.tracked) useAppStore.setState({ tracked });
};

/** Rebuilds the main catalog cards from every saved source without forcing untracked cards back. */
export const syncSourceCards = (): void => {
  const sources = useSourceStore.getState().sources;
  const active = new Set(sources.map((s) => s.id));
  const appStore = useAppStore.getState();
  const orphanIds = new Set(appStore.apps.filter((a) => a.sourceId && !active.has(a.sourceId)).map((a) => a.sourceId as string));
  for (const id of orphanIds) appStore.clearSourceCards(id);
  for (const source of sources) applySourceToCatalog(source, false);
};

// Saved sources and catalog cards hydrate separately; sync once both are ready.
let syncQueued = false;
const queueSync = () => {
  if (syncQueued) return;
  syncQueued = true;
  setTimeout(() => {
    syncQueued = false;
    if (!useSourceStore.persist.hasHydrated() || !useAppStore.persist.hasHydrated()) return;
    syncSourceCards();
  }, 0);
};
useSourceStore.persist.onFinishHydration(queueSync);
useAppStore.persist.onFinishHydration(queueSync);
if (useSourceStore.persist.hasHydrated() && useAppStore.persist.hasHydrated()) queueSync();
