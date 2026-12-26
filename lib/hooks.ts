import { useMemo } from "react";
import { latestRelease, useAppStore } from "@/store/useAppStore";
import type { FileTypeFilter, IndexedApp, IpaRelease } from "@/store/types";

export interface AppWithRelease {
  app: IndexedApp;
  release?: IpaRelease;
}

/** Catalog apps that have an indexed .ipa/.deb/.dylib release (of the given type), ordered by chart rank. */
export function useCatalog(filter: FileTypeFilter = "all", hideBeta = false): AppWithRelease[] {
  const apps = useAppStore((s) => s.apps);
  const releases = useAppStore((s) => s.releases);
  return useMemo(() => {
    const grouped = new Map<string, IpaRelease[]>();
    for (const r of releases) {
      const list = grouped.get(r.appId);
      if (list) list.push(r);
      else grouped.set(r.appId, [r]);
    }
    const seen = new Set<string>();
    const out: AppWithRelease[] = [];
    for (const app of apps) {
      if (!app.inCatalog || seen.has(app.id)) continue;
      seen.add(app.id);
      const release = latestRelease(grouped.get(app.id) ?? [], app.id, filter, hideBeta);
      if (release) out.push({ app, release });
    }
    return out.sort((a, b) => a.app.rank - b.app.rank);
  }, [apps, releases, filter, hideBeta]);
}
