import { CATEGORIES, inferCategory, metaFor } from "@/lib/categories";
import { formatBytes } from "@/lib/format";
import type { IndexedApp, IpaRelease, Source, SourceApp, SourceVersion, TrackedApp } from "@/store/types";

/** Stable catalog id for one app of one source. */
export const sourceCardId = (sourceId: string, appId: string): string => `source:${sourceId}:${appId}`;

const MAPS_TO_CATEGORY = new Map(CATEGORIES.map((c) => [c.toLowerCase(), c]));

/** Maps an AltStore-style category string to a built-in GitStore category. */
export const sourceCategory = (raw: string, app: Pick<SourceApp, "name" | "subtitle" | "description">): string => {
  const clean = raw.trim();
  const direct = MAPS_TO_CATEGORY.get(clean.toLowerCase());
  if (direct) return direct;
  return inferCategory(`${app.name} ${clean}`, [], `${app.subtitle} ${app.description}`.trim(), clean);
};

const BAD_VERSION = /^(latest|unknown|none|n\/a|tbd|placeholder|undefined|null)$/i;

/** True when a source version can be used as a card release (real .ipa link, known size, real version). */
export const usableSourceVersion = (v: SourceVersion): boolean => {
  const version = v.version.trim();
  if (!version || BAD_VERSION.test(version)) return false;
  if (!/^https?:\/\//i.test(v.downloadURL)) return false;
  if (!Number.isFinite(v.size) || v.size <= 0) return false;
  return /\.ipa([?#]|$)/i.test(v.downloadURL.trim());
};

const fileNameFromUrl = (url: string): string => {
  try {
    return decodeURIComponent(new URL(url).pathname.split("/").pop() ?? "");
  } catch {
    return "";
  }
};

const releaseDate = (v: SourceVersion, index: number, fallbackIso: string): string => {
  const time = Date.parse(v.date);
  if (!Number.isNaN(time)) return new Date(time).toISOString();
  const base = Date.parse(fallbackIso);
  return new Date((Number.isNaN(base) ? Date.now() : base) - index * 1000).toISOString();
};

export interface SourceCardSet {
  apps: IndexedApp[];
  releases: IpaRelease[];
}

const versionParts = (tag: string): number[] => (tag.match(/\d+/g) ?? []).map(Number);

/** True when a source release is newer: higher version, or same version published later. */
export const isNewerSourceRelease = (
  latest: { versionTag: string; publishedAt: string },
  current: { version: string; publishedAt?: string },
): boolean => {
  if (latest.versionTag === current.version) return false;
  const a = versionParts(latest.versionTag);
  const b = versionParts(current.version);
  if (a.length > 0 && b.length > 0) {
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      const diff = (a[i] ?? 0) - (b[i] ?? 0);
      if (diff !== 0) return diff > 0;
    }
  }
  if (!current.publishedAt) return true;
  return new Date(latest.publishedAt).getTime() > new Date(current.publishedAt).getTime();
};

export const latestSourceRelease = (releases: IpaRelease[], appId: string): IpaRelease | undefined => {
  let best: IpaRelease | undefined;
  for (const r of releases) {
    if (r.appId !== appId) continue;
    if (!best || new Date(r.publishedAt).getTime() > new Date(best.publishedAt).getTime()) best = r;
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
  const sourceApps = apps.filter((a) => a.sourceId === sourceId);
  if (sourceApps.length === 0) return tracked;
  const ids = new Set(sourceApps.map((a) => a.id));
  const known = new Set(tracked.map((t) => t.appId));
  const checkedAt = refreshedAt || new Date().toISOString();
  const next = tracked.map((t) => {
    if (!ids.has(t.appId)) return t;
    const latest = latestSourceRelease(releases, t.appId);
    if (!latest) return t;
    return {
      ...t,
      latestVersion: latest.versionTag,
      hasUpdate: isNewerSourceRelease(latest, { version: t.currentVersion, publishedAt: t.currentPublishedAt }),
      lastCheckedAt: checkedAt,
    };
  });
  if (!addMissing) return next;
  const additions: TrackedApp[] = [];
  for (const app of sourceApps) {
    if (known.has(app.id)) continue;
    const latest = latestSourceRelease(releases, app.id);
    if (!latest) continue;
    additions.push({
      appId: app.id,
      currentVersion: latest.versionTag,
      latestVersion: latest.versionTag,
      hasUpdate: false,
      trackedAt: checkedAt,
      currentPublishedAt: latest.publishedAt,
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
  let order = 0;

  for (const app of source.apps) {
    const versions = app.versions.map((v, index) => ({ v, index })).filter(({ v }) => usableSourceVersion(v));
    if (versions.length === 0) continue;

    const cardId = sourceCardId(source.id, app.id);
    const category = sourceCategory(app.category, app);
    const meta = metaFor(category);
    const developer = app.developerName || source.owner || source.name;
    const tagline = app.subtitle || (app.developerName ? `By ${app.developerName}` : app.category || `From ${source.name}`);
    order += 1;

    apps.push({
      id: cardId,
      name: app.name,
      displayName: app.name,
      tagline,
      repo: source.repo || source.name,
      category,
      stars: 0,
      iconUrl: app.iconURL,
      iconColors: [meta.color, "#111118"],
      glyph: meta.icon,
      description: app.description || app.subtitle || tagline,
      isFeatured: false,
      rank: -order,
      license: developer,
      minIos: "",
      inCatalog: true,
      sourceId: source.id,
      sourceAppId: app.id,
    });

    for (const { v, index } of versions) {
      const releaseId = `${cardId}@${v.version}`;
      if (seenReleaseIds.has(releaseId)) continue;
      seenReleaseIds.add(releaseId);
      const urlName = fileNameFromUrl(v.downloadURL);
      const ipaName = /\.ipa$/i.test(urlName) ? urlName : `${app.name.replace(/[^\w.-]+/g, "_")}-${v.version}.ipa`;
      releases.push({
        id: releaseId,
        appId: cardId,
        versionTag: v.version,
        ipaName,
        ipaUrl: v.downloadURL,
        fileType: "ipa",
        prerelease: /alpha|beta|rc\d*|nightly|preview/i.test(v.releaseChannel),
        releaseUrl: app.githubURL || (source.repo ? `https://github.com/${source.repo}` : source.jsonURL),
        fileSizeBytes: v.size,
        fileSizeFormatted: formatBytes(v.size),
        downloadCount: 0,
        publishedAt: releaseDate(v, index, source.lastRefreshedAt),
        body: v.localizedDescription,
        sha256: v.sha256,
      });
    }
  }

  return { apps, releases };
}
