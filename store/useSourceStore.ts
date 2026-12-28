import { create } from "zustand";
import { persist, type PersistStorage, type StorageValue } from "zustand/middleware";
import { addLog } from "@/lib/activity-log";
import { mergeSourceTracking } from "@/lib/source-cards";
import { sanitizeSavedSources } from "@/lib/source-parse";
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
    try {
      const saved: unknown = JSON.parse(raw);
      if (!saved || typeof saved !== "object" || !("state" in saved)) return null;
      return saved as StorageValue<SourceState>;
    } catch {
      console.warn("Saved sources are not valid JSON");
      return null;
    }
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
        const sources = Array.isArray(get().sources) ? get().sources : [];
        const jsonURL = typeof source.jsonURL === "string" ? source.jsonURL.toLowerCase() : "";
        const repo = typeof source.repo === "string" ? source.repo.toLowerCase() : "";
        const dup = sources.find(
          (s) =>
            s &&
            (s.id === source.id ||
              (jsonURL !== "" && typeof s.jsonURL === "string" && s.jsonURL.toLowerCase() === jsonURL) ||
              (repo !== "" && typeof s.repo === "string" && s.repo.toLowerCase() === repo)),
        );
        if (dup) throw new Error(`This source is already added (${dup.name || dup.id}).`);
        set((s) => ({ sources: [source, ...(Array.isArray(s.sources) ? s.sources : [])] }));
        // Source apps also become cards in the main catalog (Apps tab, top cards, search).
        applySourceToCatalog(source, true);
        return source;
      },
      removeSource: (id) => {
        useAppStore.getState().clearSourceCards(id);
        set((s) => ({ sources: (Array.isArray(s.sources) ? s.sources : []).filter((x) => x && x.id !== id) }));
      },
      refreshSource: async (id) => {
        const sources = Array.isArray(get().sources) ? get().sources : [];
        const existing = sources.find((x) => x && x.id === id);
        if (!existing) throw new Error("This source is no longer in your list.");
        const label = existing.name || existing.id;
        addLog("info", `Source refresh started: ${label}.`);
        try {
          const token = activeToken(useAppStore.getState()) || undefined;
          const updated = await refreshSourceData(existing, token);
          const clean = sanitizeSavedSources([updated])[0];
          if (!clean) throw new Error("The source returned data that could not be read.");
          set((s) => ({ sources: (Array.isArray(s.sources) ? s.sources : []).map((x) => (x && x.id === id ? clean : x)) }));
          applySourceToCatalog(clean, false);
          addLog("ok", `Source refreshed: ${clean.name} (${clean.apps.length} apps).`);
          return clean;
        } catch (error) {
          addLog("error", `Source refresh failed: ${label} — ${error instanceof Error ? error.message : "unknown error"}`);
          throw error;
        }
      },
      refreshAllSources: async () => {
        const sources = Array.isArray(get().sources) ? get().sources : [];
        const ids = sources.filter((x) => x && typeof x.id === "string" && x.id).map((x) => x.id);
        if (ids.length === 0) {
          addLog("info", "Source refresh skipped: no sources added.");
          return { refreshed: 0, failed: 0 };
        }
        addLog("info", `Source refresh started for ${ids.length} sources.`);
        const results: PromiseSettledResult<Source>[] = new Array(ids.length);
        let cursor = 0;
        const worker = async () => {
          for (;;) {
            const index = cursor;
            cursor += 1;
            if (index >= ids.length) return;
            try {
              results[index] = { status: "fulfilled", value: await get().refreshSource(ids[index]) };
            } catch (reason) {
              results[index] = { status: "rejected", reason };
            }
          }
        };
        await Promise.all(Array.from({ length: Math.min(3, ids.length) }, () => worker()));
        const failed = results.filter((r) => r && r.status === "rejected").length;
        const refreshed = ids.length - failed;
        results.forEach((r, i) => {
          if (r && r.status === "rejected") console.warn("Source refresh failed", ids[i], r.reason);
        });
        addLog("info", `Source refresh finished: ${refreshed} refreshed, ${failed} failed.`);
        return { refreshed, failed };
      },
    }),
    {
      name: "sources-storage",
      storage: sourceStorage,
      partialize: (s) => ({ sources: s.sources }) as SourceState,
      merge: (persisted, current) => ({
        ...current,
        sources: sanitizeSavedSources((persisted as { sources?: unknown } | undefined)?.sources),
      }),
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
  const sources = Array.isArray(useSourceStore.getState().sources) ? useSourceStore.getState().sources : [];
  const ids = sources
    .filter((s) => {
      if (!s || typeof s.id !== "string" || !s.id) return false;
      const at = Date.parse(s.lastRefreshedAt);
      return Number.isNaN(at) || now - at >= maxAgeMs;
    })
    .map((s) => s.id);
  if (ids.length === 0) return { refreshed: 0, failed: 0 };
  const results: PromiseSettledResult<Source>[] = new Array(ids.length);
  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= ids.length) return;
      try {
        results[index] = { status: "fulfilled", value: await useSourceStore.getState().refreshSource(ids[index]) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, ids.length) }, () => worker()));
  const failed = results.filter((r) => r && r.status === "rejected").length;
  results.forEach((r, i) => {
    if (r && r.status === "rejected") console.warn("Auto source refresh failed", ids[i], r.reason);
  });
  return { refreshed: ids.length - failed, failed };
};

/** Rebuilds one source's catalog cards and tracked versions in the main store. */
const applySourceToCatalog = (source: Source, addMissingTracking: boolean): void => {
  if (!source || typeof source !== "object") return;
  try {
    const appStore = useAppStore.getState();
    appStore.setSourceCards(source);
    const after = useAppStore.getState();
    const tracked = mergeSourceTracking(after.tracked, after.apps, after.releases, source.id, source.lastRefreshedAt, addMissingTracking);
    if (tracked !== after.tracked) useAppStore.setState({ tracked });
  } catch (error) {
    console.warn("Source cards failed", error);
    addLog("error", `Source cards failed: ${source.name || source.id || "source"} — ${error instanceof Error ? error.message : "unknown error"}`);
  }
};

/** Rebuilds the main catalog cards from every saved source without forcing untracked cards back. */
export const syncSourceCards = (): void => {
  try {
    const rawSources = useSourceStore.getState().sources;
    const sources = Array.isArray(rawSources) ? rawSources.filter((s) => s && typeof s.id === "string") : [];
    const active = new Set(sources.map((s) => s.id));
    const appStore = useAppStore.getState();
    const apps = Array.isArray(appStore.apps) ? appStore.apps : [];
    const orphanIds = new Set(apps.filter((a) => a && a.sourceId && !active.has(a.sourceId)).map((a) => a.sourceId as string));
    for (const id of orphanIds) appStore.clearSourceCards(id);
    for (const source of sources) applySourceToCatalog(source, false);
  } catch (error) {
    addLog("error", `Source catalog sync failed: ${error instanceof Error ? error.message : "unknown error"}`);
  }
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
