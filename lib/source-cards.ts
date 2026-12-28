import { CATEGORIES, inferCategory, metaFor } from "@/lib/categories";
import { formatBytes } from "@/lib/format";
import type { IndexedApp, IpaRelease, Source, SourceApp, SourceVersion, TrackedApp } from "@/store/types";

/** Stable catalog id for one app of one source. */
export const sourceCardId = (sourceId: string, appId: string): string => `source:${sourceId}:${appId}`;

/** Upper limit on releases built from one source, to keep huge sources from freezing the app. */
export const MAX_SOURCE_CARDS = 500;
export const MAX_SOURCE_RELEASES = 3_000;

const MAPS_TO_CATEGORY = new Map(CATEGORIES.map((c) => [c.toLowerCase(), c]));

const text = (value: unknown, max = 2_000): string => {
  const out = typeof value === "string" ? value.trim() : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  return out.length > max ? out.slice(0, max) : out;
};

/** Maps an AltStore-style category string to a built-in GitStore category. */
export const sourceCategory = (raw: string, app: Pick<SourceApp, "name" | "subtitle" | "description">): string => {
  const clean = text(raw, 200);
  const direct = MAPS_TO_CATEGORY.get(clean.toLowerCase());
  if (direct) return direct;
  const name = text(app?.name, 300);
  const subtitle = text(app?.subtitle, 500);
  const description = text(app?.description, 2_000);
  return inferCategory(`${name} ${clean}`, [], `${subtitle} ${description}`.trim(), clean);
};

const BAD_VERSION = /^(latest|unknown|none|n\/a|tbd|placeholder|undefined|null)$/i;

/** True when a source version can be used as a card release (real .ipa link, known size, real version). */
export const usableSourceVersion = (v: SourceVersion): boolean => {
  if (!v || typeof v !== "object") return false;
  const version = text(v.version, 200);
  const downloadURL = text(v.downloadURL, 2_000);
  if (!version || BAD_VERSION.test(version)) return false;
  if (!/^https?:\/\//i.test(downloadURL)) return false;
  if (typeof v.size !== "number" || !Number.isFinite(v.size) || v.size <= 0) return false;
  return /\.ipa([?#]|$)/i.test(downloadURL);
};

const fileNameFromUrl = (url: string): string => {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    return "";
  }
};

const releaseDate = (v: SourceVersion, index: number, fallbackIso: string): string => {
  const time = Date.parse(text(v?.date, 100));
  if (!Number.isNaN(time)) return new Date(time).toISOString();
  const base = Date.parse(text(fallbackIso, 100));
  return new Date((Number.isNaN(base) ? Date.now() : base) - index * 1000).toISOString();
};

export interface SourceCardSet {
  apps: IndexedApp[];
  releases: IpaRelease[];
}

const versionParts = (tag: unknown): number[] => (text(tag, 200).match(/\d+/g) ?? []).map(Number);

/** True when a source release is newer: higher version, or same version published later. */
export const isNewerSourceRelease = (
  latest: { versionTag: string; publishedAt: string },
  current: { version: string; publishedAt?: string },
): boolean => {
  const latestTag = text(latest?.versionTag, 200);
  const currentTag = text(current?.version, 200);
  if (latestTag === currentTag) return false;
  const a = versionParts(latestTag);
  const b = versionParts(currentTag);
  if (a.length > 0 && b.length > 0) {
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      const diff = (a[i] ?? 0) - (b[i] ?? 0);
      if (diff !== 0) return diff > 0;
    }
  }
  const published = Date.parse(text(current?.publishedAt, 100));
  if (Number.isNaN(published)) return true;
  const latestTime = Date.parse(text(latest?.publishedAt, 100));
  return Number.isFinite(latestTime) && latestTime > published;
};

export const latestSourceRelease = (releases: IpaRelease[], appId: string): IpaRelease | undefined => {
  if (!Array.isArray(releases) || typeof appId !== "string") return undefined;
  let best: IpaRelease | undefined;
  let bestTime = -Infinity;
  for (const r of releases) {
    if (!r || typeof r !== "object" || r.appId !== appId) continue;
    const time = Date.parse(text(r.publishedAt, 100));
    const value = Number.isNaN(time) ? -Infinity : time;
    if (!best || value > bestTime) {
      best = r;
      bestTime = value;
    }
  }
  return best;
};

/**
 * Updates tracked rows for one source's cards after a refresh. Existing rows compare
 * the newest source version with the stored current version; missing rows are added
 * when asked. Other tracked apps stay as they are.
 */
export function mergeSourceTracking(
  tracked: TrackedApp[],
  apps: IndexedApp[],
  releases: IpaRelease[],
  sourceId: string,
  refreshedAt: string,
  addMissing = true,
): TrackedApp[] {
  const trackedList = Array.isArray(tracked) ? tracked.filter((t) => t && typeof t === "object" && typeof t.appId === "string") : [];
  const appList = Array.isArray(apps) ? apps.filter((a) => a && typeof a === "object" && a.sourceId === sourceId) : [];
  if (appList.length === 0) return trackedList;
  const ids = new Set(appList.map((a) => a.id));
  const checkedAt = text(refreshedAt, 100) || new Date().toISOString();
  const next = trackedList.map((t) => {
    if (!ids.has(t.appId)) return t;
    const latest = latestSourceRelease(releases, t.appId);
    if (!latest) return t;
    return {
      ...t,
      currentVersion: text(t.currentVersion, 200),
      latestVersion: text(latest.versionTag, 200),
      hasUpdate: isNewerSourceRelease(latest, { version: text(t.currentVersion, 200), publishedAt: t.currentPublishedAt }),
      lastCheckedAt: checkedAt,
    };
  });
  if (!addMissing) return next;
  const known = new Set(next.map((t) => t.appId));
  const additions: TrackedApp[] = [];
  for (const app of appList) {
    if (known.has(app.id)) continue;
    known.add(app.id);
    const latest = latestSourceRelease(releases, app.id);
    if (!latest) continue;
    const version = text(latest.versionTag, 200);
    additions.push({
      appId: app.id,
      currentVersion: version,
      latestVersion: version,
      hasUpdate: false,
      trackedAt: checkedAt,
      currentPublishedAt: text(latest.publishedAt, 100),
      lastCheckedAt: checkedAt,
    });
  }
  return additions.length > 0 ? [...next, ...additions] : next;
}

/**
 * Turns a source's apps into catalog cards and IPA releases, so they work in the
 * Apps tab, top cards and search like GitHub cards. Versions without a known size
 * or an .ipa link stay only in the Sources tab.
 */
export function sourceCardsFor(source: Source): SourceCardSet {
  const apps: IndexedApp[] = [];
  const releases: IpaRelease[] = [];
  const seenReleaseIds = new Set<string>();
  const seenCardIds = new Set<string>();
  const sourceId = text(source?.id, 300);
  const sourceName = text(source?.name, 300) || sourceId || "Source";
  const sourceOwner = text(source?.owner, 300);
  const sourceRepo = text(source?.repo, 500);
  const sourceJsonUrl = text(source?.jsonURL, 2_000);
  const sourceRefreshedAt = text(source?.lastRefreshedAt, 100);
  const sourceApps = Array.isArray(source?.apps) ? source.apps : [];
  let order = 0;

  for (const app of sourceApps) {
    try {
      if (!app || typeof app !== "object") continue;
      const appName = text(app.name, 300);
      if (!appName) continue;
      const rawVersions = Array.isArray(app.versions) ? app.versions : [];
      const versions = rawVersions
        .slice(0, 30)
        .map((v, index) => ({ v, index }))
        .filter(({ v }) => v && typeof v === "object" && usableSourceVersion(v));
      if (versions.length === 0) continue;

      const appId = text(app.id, 300) || appName.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60) || "app";
      const cardId = sourceCardId(sourceId, appId);
      if (seenCardIds.has(cardId)) continue;
      seenCardIds.add(cardId);
      if (apps.length >= MAX_SOURCE_CARDS) continue;

      const rawCategory = text(app.category, 200);
      const subtitle = text(app.subtitle, 500);
      const description = text(app.description, 5_000);
      const developerName = text(app.developerName, 300);
      const category = sourceCategory(rawCategory, { name: appName, subtitle, description });
      const meta = metaFor(category);
      const developer = developerName || sourceOwner || sourceName;
      const tagline = subtitle || (developerName ? `By ${developerName}` : rawCategory || `From ${sourceName}`);
      const githubURL = text(app.githubURL, 2_000);
      const iconURL = text(app.iconURL, 2_000);
      order += 1;

      apps.push({
        id: cardId,
        name: appName,
        displayName: appName,
        tagline,
        repo: sourceRepo || sourceName,
        category,
        stars: 0,
        iconUrl: iconURL,
        iconColors: [meta.color, "#111118"],
        glyph: meta.icon,
        description: description || subtitle || tagline,
        isFeatured: false,
        rank: -order,
        license: developer,
        minIos: "",
        inCatalog: true,
        sourceId,
        sourceAppId: appId,
      });

      for (const { v, index } of versions) {
        if (releases.length >= MAX_SOURCE_RELEASES) break;
        const version = text(v.version, 200);
        const downloadURL = text(v.downloadURL, 2_000);
        const releaseId = `${cardId}@${version}`;
        if (seenReleaseIds.has(releaseId)) continue;
        seenReleaseIds.add(releaseId);
        const urlName = fileNameFromUrl(downloadURL);
        const safeAppName = appName.replace(/[^\w.-]+/g, "_");
        const ipaName = /\.ipa$/i.test(urlName) ? urlName : `${safeAppName}-${version.replace(/[^\w.-]+/g, "_")}.ipa`;
        const size = typeof v.size === "number" && Number.isFinite(v.size) ? v.size : 0;
        releases.push({
          id: releaseId,
          appId: cardId,
          versionTag: version,
          ipaName,
          ipaUrl: downloadURL,
          fileType: "ipa",
          prerelease: /alpha|beta|rc\d*|nightly|preview/i.test(text(v.releaseChannel, 100)),
          releaseUrl: githubURL || (sourceRepo ? `https://github.com/${sourceRepo}` : sourceJsonUrl),
          fileSizeBytes: size,
          fileSizeFormatted: formatBytes(size),
          downloadCount: 0,
          publishedAt: releaseDate(v, index, sourceRefreshedAt),
          body: text(v.localizedDescription, 5_000),
          sha256: text(v.sha256, 200),
        });
      }
    } catch {
      // A broken app entry must not block the rest of the source.
    }
  }

  return { apps, releases };
}
