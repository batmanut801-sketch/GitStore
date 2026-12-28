import { create } from "zustand";
import { persist } from "zustand/middleware";
import { clampDepth, DEFAULT_DEPTH, DEFAULT_PRESET, type DepthPreset, DEPTH_PRESETS, type ScanDepth } from "@/lib/scan-depth";
import { captureSessionFor, forgetSession, restoreSession, switchSession } from "@/lib/session";
import type { SavedLogin } from "@/lib/logins";
import type { OpenMethod, OpenPreference } from "@/lib/sideload";
import { CATEGORIES, normalizeCategory } from "@/lib/categories";
import {
  fetchIpaReleases,
  type GhRepo,
  isNewerRelease,
  isRateLimitError,
  logGithubError,
  normalizeGitHubRepoUrl,
  scanRepository,
  searchTopic,
  setReleaseDepth,
  TOPIC_PAGE_SIZE,
  setTokenProvider,
  UPDATE_RELEASES_PER_PAGE,
} from "@/lib/github";
import { addLog } from "@/lib/activity-log";
import { findDeadApps, type DeadLinkProgress } from "@/lib/dead-links";
import { DEFAULT_FILE_TYPES, isPrerelease, matchesFilter, normalizeFileType, setEnabledFileTypes } from "@/lib/file-types";
import { sanitizeOpenPreference, sanitizeOpenWithByApp } from "@/lib/sideload";
import { filterValidItems, isValidIpaRelease } from "@/lib/ipa-validation";
import { createSeedReleases, createSeedTracked, SEED_APPS, SEED_MANGA_IDS } from "./seed";
import { appStorage, trackLoading, useStorageStatus } from "./storage";
import { sourceCardsFor } from "@/lib/source-cards";
import type { FileTypeFilter, IndexedApp, IpaRelease, ScanItem, ScannedLinkEntry, ScannerState, Source, TrackedApp } from "./types";

export const DEFAULT_TOPICS = [
  "sideloading", "altstore", "trollstore", "ios-app", "jailbreak-tweak",
  "sidestore", "ios-emulator", "ios-tweak", "jailbreak", "ipa", "ios-sideloading", "rootless",
] as const;
export const TOPICS = DEFAULT_TOPICS;

/** Lowercases a topic, strips a typed "topic:" prefix and keeps GitHub's allowed characters. */
export const normalizeTopic = (raw: string): string =>
  raw.trim().replace(/^topic:/i, "").trim().toLowerCase().replace(/\s+/g, "-").replace(/[^a-z0-9-]/g, "").replace(/^-+|-+$/g, "").slice(0, 50);

export const getAllTopics = (custom: string[]): string[] => [...DEFAULT_TOPICS, ...custom.filter((t) => !(DEFAULT_TOPICS as readonly string[]).includes(t))];

/** The token requests should use: empty when none is saved or the toggle is off. */
export const activeToken = (s: { token: string; useToken: boolean }): string => (s.useToken ? s.token : "");

const DEFAULT_CATEGORIES = [
  "All",
  "Emulators",
  "Utilities",
  "Tweaks & Customization",
  "Media & Streaming",
  "Games",
  "System & Virtualization",
  "Productivity",
  "Development",
  "Audio & Music",
  "Manga",
  "Anime",
];

/** "All", the built-in categories, then the user's own (no duplicates, case-insensitive). */
export const getAllCategories = (custom: string[] = useAppStore.getState().customCategories): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of [...DEFAULT_CATEGORIES, ...CATEGORIES, ...custom]) {
    const key = c.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(c);
  }
  return out;
};

interface AppState {
  apps: IndexedApp[];
  releases: IpaRelease[];
  tracked: TrackedApp[];
  scanner: ScannerState;
  /** Release ids found by scans, newest first. */
  discovered: string[];
  token: string;
  /** When off, the saved token is ignored and GitHub is used without one. */
  useToken: boolean;
  /** When on, newly found IPAs are added to the catalog automatically. */
  autoAdd: boolean;
  /** Total apps added to the catalog automatically. */
  autoAddedCount: number;
  /** Categories created by the user. */
  customCategories: string[];
  /** Search suggestions added by the user, shown after the defaults. */
  customSuggestedSearches: string[];
  /** Topics the user added to the monitored list. */
  customTopics: string[];
  /** Category given to cards that searches add; null lets each card pick its own. */
  targetCategory: string | null;
  /** Manual Search keeps loading the next GitHub pages by itself while Auto-Add is on. */
  autoPage: boolean;
  setAutoPage: (on: boolean) => void;
  /** Most pages an automatic crawl visits; 0 means every page until GitHub has no more results. */
  autoPageMax: number;
  setAutoPageMax: (pages: number) => void;
  /** Seconds to wait between automatic page requests. */
  autoAdvanceDelaySeconds: number;
  setAutoAdvanceDelaySeconds: (seconds: number) => void;
  /** Repositories with fewer GitHub stars are hidden from results and never auto-added. */
  minStarsFilter: number;
  setMinStarsFilter: (stars: number) => void;
  /** Hides pre-release and beta releases from results and keeps them out of auto-add. */
  hidePrereleases: boolean;
  setHidePrereleases: (hide: boolean) => void;
  /** Package type the Search tab shows and searches add; "all" accepts .ipa, .deb and .dylib. */
  fileTypeFilter: FileTypeFilter;
  setFileTypeFilter: (filter: FileTypeFilter) => void;
  /** File extensions (without the dot) scanned for and offered as filters. Defaults to ipa only. */
  fileTypes: string[];
  /** Adds an extension such as "tipa" or ".zip". Returns an error message, or null when added. */
  addFileType: (raw: string) => string | null;
  removeFileType: (type: string) => void;
  /** How release files are opened by default; "ask" lets the sheet wait for a pick. */
  openWith: OpenPreference;
  translateLanguage: string;
  setTranslateLanguage: (code: string) => void;
  setOpenWith: (method: OpenPreference) => void;
  /** Choice made for one app, overriding the default. */
  openWithByApp: Record<string, OpenMethod>;
  setAppOpenWith: (appId: string, method: OpenMethod | null) => void;
  /** URL scheme template for "Custom URL scheme"; {url} is replaced by the encoded file link. */
  customScheme: string;
  setCustomScheme: (template: string) => void;
  /** Built-in downloader: number of pieces a file is split into. */
  downloadPieces: number;
  setDownloadPieces: (n: number) => void;
  /** Built-in downloader speed limit in KB/s across all pieces; 0 is unlimited. */
  downloadSpeedLimitKbps: number;
  setDownloadSpeedLimit: (kbps: number) => void;
  /** How deep Deep Scan reads GitHub: a preset, or custom values. */
  depthPreset: DepthPreset;
  scanDepth: ScanDepth;
  setDepthPreset: (preset: Exclude<DepthPreset, "custom">) => void;
  setScanDepth: (patch: Partial<ScanDepth>) => void;
  /** Accounts the person saved from the sign-in browser. */
  savedLogins: SavedLogin[];
  activeLoginId: string | null;
  addSavedLogin: (login: Omit<SavedLogin, "id" | "savedAt">) => string | null;
  removeSavedLogin: (id: string) => void;
  /** Makes the account active and swaps the browser and app session to its saved cookies. */
  setActiveLogin: (id: string | null) => Promise<"restored" | "none" | "failed">;
  /** Saves the in-app browser's current GitHub session for this account. */
  captureLoginSession: (id: string) => Promise<boolean>;
  /** Drops duplicate repositories/IPAs whenever scans add cards. */
  autoRemoveDuplicates: boolean;
  /** Repositories skipped because they had no .ipa release or an unknown file size. */
  skippedCount: number;
  /** Persistent index of every link/repository already scanned (newest first). */
  scanHistory: ScannedLinkEntry[];
  /** Repos the last topic/deep scan skipped because they were already scanned or indexed. */
  historySkipped: number;
  scanError: string | null;
  updatesError: string | null;
  checkingUpdates: boolean;
  /** Live progress of an update scan. */
  checkProgress: { done: number; total: number };

  isLinkAlreadyScanned: (urlOrRepo: string) => ScannedLinkEntry | undefined;
  /** True when the link was scanned before, is in the catalog (by repo or download URL) or was checked within 24h. */
  shouldSkipRepoScan: (urlOrRepo: string) => boolean;
  recordScannedLink: (entry: Omit<ScannedLinkEntry, "id" | "scannedAt">) => void;
  clearScanHistory: () => void;
  removeScanHistoryItem: (idOrUrl: string) => void;
  setToken: (token: string) => void;
  setUseToken: (on: boolean) => void;
  setAutoAdd: (on: boolean) => void;
  setAutoRemoveDuplicates: (enabled: boolean) => void;
  /** Adds a custom category. Returns its stored name, or null when the name is empty. */
  addCustomCategory: (name: string) => string | null;
  removeCustomCategory: (name: string) => void;
  /** Adds a custom suggested search. Returns the stored text, or null when empty. */
  addSuggestedSearch: (query: string) => string | null;
  removeSuggestedSearch: (query: string) => void;
  /** Imports parsed suggestions. Returns how many custom suggestions were added. */
  importSuggestedSearches: (queries: string[], mode: "merge" | "replace") => number;
  /** Adds a monitored topic. Returns the stored topic, or null when it is empty after cleanup. */
  addCustomTopic: (topic: string) => string | null;
  removeCustomTopic: (topic: string) => void;
  /** Restores the default topic list. */
  resetTopics: () => void;
  /** Adds parsed topics (already cleaned). Returns how many were newly added. */
  importTopics: (topics: string[], mode: "merge" | "replace") => number;
  /** Cards the person picked to appear first in the Apps tab's top cards. */
  pinnedTopIds: string[];
  /** Default top cards the person removed from the carousel. */
  hiddenTopIds: string[];
  addTopCard: (appId: string) => void;
  removeTopCard: (appId: string) => void;
  resetTopCards: () => void;
  /** Scans one topic. Returns how many repositories with .ipa releases were found. */
  scanTopic: (topic: string) => Promise<number>;
  /** Restores the default suggestions by dropping every custom one. */
  resetSuggestedSearches: () => void;
  /** Rebuilds the catalog cards and releases for one repo.json source. */
  setSourceCards: (source: Source) => void;
  /** Removes the catalog cards, releases and tracking that came from a source. */
  clearSourceCards: (sourceId: string) => void;
  setAppCategory: (appId: string, category: string) => void;
  setTargetCategory: (category: string | null) => void;
  /** Merges duplicate apps and purges entries without a valid .ipa. Returns how many were removed. */
  removeDuplicates: () => number;
  /** Removes every card without a verified .ipa file size. Counts feed the skipped total. */
  removeUnknownSizeCards: () => { removedCount: number; remainingCount: number };
  /** Removes cards by id along with their releases, tracking rows and discovered entries. */
  removeDeadCards: (deadAppIds: string[]) => { removedCount: number; remainingCount: number };
  /** Checks every card's download link and removes those that are explicitly dead (404/410/malformed). */
  scanAndRemoveDeadLinks: (onProgress?: DeadLinkProgress) => Promise<{ removedCount: number; remainingCount: number }>;
  toggleTrack: (appId: string) => void;
  /** Ids of cards the person removed; scans and seeds never bring them back. */
  removedAppIds: string[];
  /** Removes a card, its releases and tracking from the catalog. Returns false when the id is unknown. */
  removeApp: (id: string) => boolean;
  untrack: (appId: string) => void;
  applyUpdate: (appId: string) => void;
  toggleCatalog: (appId: string) => void;
  ingest: (items: ScanItem[], forceAdd?: boolean) => number;
  /** Saves one card to the catalog permanently. Returns false when it already exists. */
  addApp: (item: ScanItem) => boolean;
  /** Saves several cards to the catalog permanently. */
  addAll: (items: ScanItem[]) => number;
  /** Merges a restored backup into the catalog (by id or repo) without changing categories. */
  importCatalog: (items: ScanItem[]) => void;
  scanRepo: (fullName: string) => Promise<ScanItem>;
  deepScan: () => Promise<number>;
  /** Scans only apps never checked or checked >24h ago; resolves with how many were scanned. */
  checkUpdates: () => Promise<number>;
  refreshIndex: () => Promise<void>;
}

/** Every app with a known .ipa release is tracked, so update checks cover all found IPAs. */
const MAX_SCAN_HISTORY = 200;

export const historyEntryFor = (item: ScanItem): Omit<ScannedLinkEntry, "id" | "scannedAt"> => {
  const repo = item.app.repo;
  const base = { url: `https://github.com/${repo}`, normalizedRepo: repo.toLowerCase(), appName: item.app.displayName };
  const { valid } = filterValidItems([item]);
  if (valid.length > 0) {
    const r = latestRelease(item.releases, item.app.id);
    return { ...base, status: "ipa_found", assetName: r?.ipaName, fileSize: r?.fileSizeFormatted, releaseTag: r?.versionTag };
  }
  return { ...base, status: item.releases.length > 0 ? "unknown_size" : "no_ipa" };
};

export const failureHistoryStatus = (error: unknown): ScannedLinkEntry["status"] => (isRateLimitError(error) ? "rate_limited" : "error");

const SCAN_COOLDOWN_MS = 24 * 60 * 60 * 1000;

const autoTrack = (tracked: TrackedApp[], apps: IndexedApp[], releases: IpaRelease[]): TrackedApp[] => {
  const safeTracked = Array.isArray(tracked) ? tracked.filter((t) => t && typeof t === "object" && typeof t.appId === "string" && t.appId) : [];
  const seen = new Set<string>();
  const cleanTracked: TrackedApp[] = [];
  for (const t of safeTracked) {
    if (seen.has(t.appId)) continue;
    seen.add(t.appId);
    cleanTracked.push({
      ...t,
      currentVersion: typeof t.currentVersion === "string" ? t.currentVersion : "",
      latestVersion: typeof t.latestVersion === "string" ? t.latestVersion : typeof t.currentVersion === "string" ? t.currentVersion : "",
      hasUpdate: t.hasUpdate === true,
      trackedAt: typeof t.trackedAt === "string" ? t.trackedAt : new Date().toISOString(),
    });
  }
  const safeApps = Array.isArray(apps) ? apps.filter((a) => a && typeof a === "object" && typeof a.id === "string" && !a.sourceId) : [];
  const safeReleases = Array.isArray(releases) ? releases.filter((r) => r && typeof r === "object" && typeof r.appId === "string") : [];
  // Source cards have their own versions page, so GitHub update checks skip them.
  const missing = safeApps.filter((a) => !seen.has(a.id));
  if (missing.length === 0) return cleanTracked;
  const byApp = new Map<string, IpaRelease[]>();
  for (const r of safeReleases) {
    const list = byApp.get(r.appId);
    if (list) list.push(r);
    else byApp.set(r.appId, [r]);
  }
  const added: TrackedApp[] = [];
  for (const app of missing) {
    const latest = latestOf(byApp.get(app.id));
    if (!latest) continue;
    added.push({
      appId: app.id,
      currentVersion: typeof latest.versionTag === "string" ? latest.versionTag : "",
      latestVersion: typeof latest.versionTag === "string" ? latest.versionTag : "",
      hasUpdate: false,
      trackedAt: new Date().toISOString(),
      currentPublishedAt: typeof latest.publishedAt === "string" ? latest.publishedAt : undefined,
    });
  }
  return added.length > 0 ? [...cleanTracked, ...added] : cleanTracked;
};

/** Keeps one entry per app id (and per repo) in O(N); duplicates fold into the first, keeping catalog membership. */
export const dedupeApps = (list: IndexedApp[]): IndexedApp[] => {
  const slotById = new Map<string, number>();
  const slotByRepo = new Map<string, number>();
  const out: IndexedApp[] = [];
  for (const a of list) {
    // Source apps share their source's repo name, so they only fold by id.
    const repoKey = a.repo && !a.sourceId ? a.repo.toLowerCase() : "";
    const slot = slotById.get(a.id) ?? (repoKey ? slotByRepo.get(repoKey) : undefined);
    if (slot === undefined) {
      slotById.set(a.id, out.length);
      if (repoKey) slotByRepo.set(repoKey, out.length);
      out.push(a);
      continue;
    }
    const prev = out[slot];
    out[slot] = { ...prev, ...a, id: prev.id, inCatalog: prev.inCatalog || a.inCatalog };
  }
  return out;
};

interface DedupeResult {
  apps: IndexedApp[];
  releases: IpaRelease[];
  tracked: TrackedApp[];
  removed: number;
}

/** Groups apps sharing a repo, id or download URL, keeps the most complete entry of each group. */
const dedupeAll = (apps: IndexedApp[], releases: IpaRelease[], tracked: TrackedApp[]): DedupeResult => {
  const parent = apps.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    return r;
  };
  const union = (a: number, b: number) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  const owner = new Map<string, number>();
  const link = (key: string, i: number) => {
    if (!key) return;
    const prev = owner.get(key);
    if (prev === undefined) owner.set(key, i);
    else union(prev, i);
  };
  const idxById = new Map<string, number>();
  apps.forEach((a, i) => {
    link(`id:${a.id}`, i);
    link(a.repo && !a.sourceId ? `repo:${a.repo.toLowerCase()}` : "", i);
    idxById.set(a.id, i);
  });
  for (const r of releases) {
    const i = idxById.get(r.appId);
    if (i !== undefined && r.ipaUrl) { if (!apps[i].sourceId) link(`url:${r.ipaUrl}`, i); }
  }
  const relCount = new Map<string, number>();
  for (const r of releases) relCount.set(r.appId, (relCount.get(r.appId) ?? 0) + 1);
  const score = (a: IndexedApp) =>
    (relCount.get(a.id) ?? 0) * 10 + (a.inCatalog ? 5 : 0) + (a.isFeatured ? 3 : 0) + Math.min(a.description.length, 400) / 100 + (a.stars > 0 ? 1 : 0);
  const groups = new Map<number, number[]>();
  apps.forEach((_, i) => {
    const root = find(i);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  });
  const idMap = new Map<string, string>();
  const keep = new Set<number>();
  const merged = new Map<number, IndexedApp>();
  for (const members of groups.values()) {
    let best = members[0];
    for (const m of members) if (score(apps[m]) > score(apps[best])) best = m;
    keep.add(best);
    if (members.length > 1) {
      merged.set(best, { ...apps[best], inCatalog: members.some((m) => apps[m].inCatalog) });
      for (const m of members) if (m !== best) idMap.set(apps[m].id, apps[best].id);
    }
  }
  const removed = apps.length - keep.size;
  if (removed === 0) return { apps, releases, tracked, removed: 0 };
  const outApps = apps.flatMap((a, i) => (keep.has(i) ? [merged.get(i) ?? a] : []));
  const seenRel = new Set<string>();
  const outReleases: IpaRelease[] = [];
  for (const r of releases) {
    const rel = idMap.has(r.appId) ? { ...r, appId: idMap.get(r.appId) as string } : r;
    if (seenRel.has(rel.id)) continue;
    seenRel.add(rel.id);
    outReleases.push(rel);
  }
  const seenTracked = new Set<string>();
  const outTracked: TrackedApp[] = [];
  for (const t of tracked) {
    const id = idMap.get(t.appId) ?? t.appId;
    if (seenTracked.has(id)) continue;
    seenTracked.add(id);
    outTracked.push(id === t.appId ? t : { ...t, appId: id });
  }
  return { apps: outApps, releases: outReleases, tracked: outTracked, removed };
};

/** Drops releases without a real .ipa/size, apps left without any, and their tracking rows. */
export const purgeInvalid = (
  apps: IndexedApp[],
  releases: IpaRelease[],
  tracked: TrackedApp[],
  discovered: string[],
): { apps: IndexedApp[]; releases: IpaRelease[]; tracked: TrackedApp[]; discovered: string[]; removed: number } => {
  const validReleases = releases.filter(isValidIpaRelease);
  const withIpa = new Set(validReleases.map((r) => r.appId));
  const keptApps = apps.filter((a) => withIpa.has(a.id));
  const keptIds = new Set(keptApps.map((a) => a.id));
  const relIds = new Set(validReleases.filter((r) => keptIds.has(r.appId)).map((r) => r.id));
  return {
    apps: keptApps,
    releases: validReleases.filter((r) => keptIds.has(r.appId)),
    tracked: tracked.filter((t) => keptIds.has(t.appId)),
    discovered: discovered.filter((id) => relIds.has(id)),
    removed: apps.length - keptApps.length,
  };
};

/** Number of cards with no release that has a valid .ipa URL and a verified positive file size. */
export const countUnknownSizeCards = (apps: IndexedApp[], releases: IpaRelease[]): number => {
  const valid = new Set(releases.filter(isValidIpaRelease).map((r) => r.appId));
  return apps.reduce((n, a) => (valid.has(a.id) ? n : n + 1), 0);
};

const isRepoIcon = (url?: string): boolean => !!url && url.includes("raw.githubusercontent.com");

const mergeScan = (state: AppState, rawItems: ScanItem[], forceAdd = false, category?: string | null, filter: FileTypeFilter = "all"): Partial<AppState> => {
  const removed = new Set(state.removedAppIds);
  const { valid: items, skipped } = filterValidItems(rawItems.filter((i) => !removed.has(i.app.id)), filter);
  if (items.length === 0) return skipped > 0 ? { skippedCount: state.skippedCount + skipped } : {};
  const addToCatalog = state.autoAdd || forceAdd;
  const apps = [...state.apps];
  const appIdx = new Map<string, number>();
  let maxRank = 0;
  apps.forEach((a, i) => {
    appIdx.set(a.id, i);
    if (a.rank > maxRank) maxRank = a.rank;
  });
  const releases = [...state.releases];
  const relIdx = new Map<string, number>();
  releases.forEach((r, i) => {
    relIdx.set(r.id, i);
  });
  const discovered = [...state.discovered];
  const discoveredSet = new Set(discovered);
  const dropSynthetic = new Set<string>();
  let added = 0;
  for (const { app, releases: rels, synthetic } of items) {
    if (rels.length === 0) continue;
    const idx = appIdx.get(app.id) ?? -1;
    if (synthetic && idx >= 0) continue;
    if (!synthetic) dropSynthetic.add(app.id);
    if (idx >= 0) {
      const old = apps[idx];
      apps[idx] = { ...old, iconUrl: isRepoIcon(app.iconUrl) && !isRepoIcon(old.iconUrl) ? app.iconUrl : old.iconUrl, stars: app.stars, license: app.license, screenshots: app.screenshots ?? old.screenshots, whatsNew: app.whatsNew ?? old.whatsNew, storeLinks: app.storeLinks ?? old.storeLinks, category: category ? category : app.category === "Manga" || !(old.isFeatured || old.category === "Manga") ? app.category : old.category };
    } else {
      if (addToCatalog) added += 1;
      maxRank += 1;
      appIdx.set(app.id, apps.length);
      apps.push({ ...app, category: category || app.category, inCatalog: addToCatalog, rank: maxRank });
    }
    for (const r of rels) {
      const ri = relIdx.get(r.id);
      if (ri !== undefined) releases[ri] = r;
      else {
        relIdx.set(r.id, releases.length);
        releases.push(r);
      }
      if (!discoveredSet.has(r.id)) {
        discoveredSet.add(r.id);
        discovered.unshift(r.id);
      }
    }
  }
  const finalReleases =
    dropSynthetic.size > 0 ? releases.filter((r) => !(r.synthetic && dropSynthetic.has(r.appId))) : releases;
  const basic = dedupeApps(apps);
  const full = state.autoRemoveDuplicates ? dedupeAll(basic, finalReleases, state.tracked) : null;
  const dedupedApps = full ? full.apps : basic;
  const mergedReleases = full ? full.releases : finalReleases;
  const tracked = autoTrack(full ? full.tracked : state.tracked, dedupedApps, mergedReleases);
  const repos = Array.from(new Set([...state.scanner.scannedRepos, ...items.map((i) => i.app.repo)]));
  return {
    apps: dedupedApps,
    releases: mergedReleases,
    tracked,
    discovered: discovered.slice(0, 40),
    autoAddedCount: state.autoAddedCount + added,
    skippedCount: state.skippedCount + skipped,
    scanner: { ...state.scanner, scannedRepos: repos, lastScanAt: new Date().toISOString() },
  };
};

const latestOf = (list: IpaRelease[] | undefined): IpaRelease | undefined => {
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const valid = list.filter((r) => r && typeof r === "object");
  if (valid.length === 0) return undefined;
  const real = valid.some((r) => !r.synthetic) ? valid.filter((r) => !r.synthetic) : valid;
  let best = real[0];
  let bestTime = Date.parse(typeof best.publishedAt === "string" ? best.publishedAt : "");
  if (!Number.isFinite(bestTime)) bestTime = -Infinity;
  for (const r of real) {
    const time = Date.parse(typeof r.publishedAt === "string" ? r.publishedAt : "");
    if (Number.isFinite(time) && time > bestTime) {
      best = r;
      bestTime = time;
    }
  }
  return best;
};

export const latestRelease = (releases: IpaRelease[], appId: string, filter: FileTypeFilter = "all", hideBeta = false): IpaRelease | undefined => {
  if (!Array.isArray(releases) || typeof appId !== "string") return undefined;
  const matching = releases.filter((r) => r && typeof r === "object" && r.appId === appId && matchesFilter(r, filter) && !(hideBeta && isPrerelease(r)));
  const real = matching.filter((r, _i, all) => !r.synthetic || all.every((x) => x.synthetic));
  real.sort((a, b) => {
    const at = Date.parse(typeof a.publishedAt === "string" ? a.publishedAt : "");
    const bt = Date.parse(typeof b.publishedAt === "string" ? b.publishedAt : "");
    return (Number.isFinite(bt) ? bt : 0) - (Number.isFinite(at) ? at : 0);
  });
  return real[0];
};

export const DEFAULT_SUGGESTED_SEARCHES = ["Manga", "Aidoku", "Delta", "UTM", "TrollStore", "AltStore", "Sideloading", "GBA"];

type StoreSet = (p: Partial<AppState> | ((s: AppState) => Partial<AppState>)) => void;

/** Searches each topic on GitHub, reads .ipa releases of the top repositories and merges them in. */
const recordHistoryBatch = (s: AppState, entries: Omit<ScannedLinkEntry, "id" | "scannedAt">[]): Pick<AppState, "scanHistory"> => {
  const now = new Date().toISOString();
  const next = entries.map((e) => {
    const key = normalizeGitHubRepoUrl(e.normalizedRepo || e.url);
    return { ...e, normalizedRepo: key, id: `${key}@${now}`, scannedAt: now } satisfies ScannedLinkEntry;
  });
  const keys = new Set(next.map((e) => e.normalizedRepo));
  return { scanHistory: [...next.reverse(), ...s.scanHistory.filter((e) => !keys.has(e.normalizedRepo))].slice(0, MAX_SCAN_HISTORY) };
};

/** Repositories read at once; keeps the JS thread and the network from being flooded. */
const SCAN_CONCURRENCY = 6;

/** Update checks run at once. Each check reads only the newest releases of one repo. */
const UPDATE_CONCURRENCY = 8;

/** Results are applied and saved together in groups of this size, not once per app. */
const UPDATE_BATCH = 20;

/** Large scans keep only a short log so 500 apps do not flood the screen or the log file. */
const UPDATE_LOG_LIMIT = 20;

async function runTopicScan(update: StoreSet, get: () => AppState, topics: string[], pages = 1): Promise<number> {
  update((s) => ({ scanError: null, historySkipped: 0, scanner: { ...s.scanner, isScanning: true } }));
  const token = activeToken(get()) || undefined;
  let found = 0;
  let lastError: unknown = null;
  try {
    outer: for (const topic of topics) {
     for (let page = 1; page <= pages; page += 1) {
      let repos: GhRepo[];
      try {
        repos = await searchTopic(topic, token, page);
      } catch (error) {
        logGithubError("Topic search failed", error);
        lastError = error;
        if (isRateLimitError(error)) break outer;
        break;
      }
      if (repos.length === 0) break;
      const fresh = repos.filter((r) => !get().shouldSkipRepoScan(r.full_name));
      const skipped = repos.length - fresh.length;
      const items: ScanItem[] = [];
      const history: Omit<ScannedLinkEntry, "id" | "scannedAt">[] = [];
      for (let i = 0; i < fresh.length; i += SCAN_CONCURRENCY) {
        const chunk = fresh.slice(i, i + SCAN_CONCURRENCY);
        const results = await Promise.allSettled(chunk.map((r) => scanRepository(r.full_name, token, r)));
        results.forEach((res, j) => {
          if (res.status === "fulfilled") {
            items.push(res.value);
            history.push(historyEntryFor(res.value));
          } else {
            lastError = res.reason;
            const full = chunk[j].full_name;
            history.push({ url: `https://github.com/${full}`, normalizedRepo: full.toLowerCase(), status: failureHistoryStatus(res.reason) });
          }
        });
      }
      found += filterValidItems(items).valid.length;
      // One store update per page of results instead of one per repository.
      update((s) => ({ ...mergeScan(s, items), ...recordHistoryBatch(s, history), historySkipped: s.historySkipped + skipped }));
      if (repos.length < TOPIC_PAGE_SIZE) break;
     }
    }
    if (found === 0 && lastError) throw lastError;
    return found;
  } catch (error) {
    logGithubError("Topic scan failed", error);
    update({ scanError: error instanceof Error ? error.message : "Scan failed." });
    throw error;
  } finally {
    update((s) => ({ scanner: { ...s.scanner, isScanning: false } }));
  }
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      apps: dedupeApps(SEED_APPS),
      releases: createSeedReleases(),
      tracked: createSeedTracked(),
      scanner: { totalIndexed: 0, lastScanAt: null, isScanning: false, scannedRepos: [] },
      discovered: [],
      token: "",
      useToken: true,
      autoAdd: true,
      autoAddedCount: 0,
      customCategories: [],
      customSuggestedSearches: [],
      customTopics: [],
      targetCategory: null,
      autoPage: false,
      setAutoPage: (on) => set({ autoPage: on }),
      autoPageMax: 5,
      depthPreset: DEFAULT_PRESET,
      scanDepth: DEFAULT_DEPTH,
      setDepthPreset: (preset) => {
        const found = DEPTH_PRESETS.find((p) => p.id === preset);
        if (!found) return;
        setReleaseDepth(found.depth.releasesPerRepo);
        set({ depthPreset: preset, scanDepth: found.depth });
      },
      setScanDepth: (patch) => {
        const next = clampDepth({ ...get().scanDepth, ...patch });
        setReleaseDepth(next.releasesPerRepo);
        set({ depthPreset: "custom", scanDepth: next });
      },
      savedLogins: [],
      activeLoginId: null,
      addSavedLogin: (login) => {
        const label = login.label.trim();
        if (!label) return null;
        const dup = get().savedLogins.find((l) => l.provider === login.provider && l.label.toLowerCase() === label.toLowerCase() && l.loginUrl === login.loginUrl);
        if (dup) return dup.id;
        const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
        set((st) => ({ savedLogins: [...st.savedLogins, { ...login, label, id, savedAt: new Date().toISOString() }], activeLoginId: id }));
        return id;
      },
      removeSavedLogin: (id) => {
        const wasActive = get().activeLoginId === id;
        set((st) => ({ savedLogins: st.savedLogins.filter((l) => l.id !== id), activeLoginId: st.activeLoginId === id ? null : st.activeLoginId }));
        void forgetSession(id);
        if (wasActive) void switchSession(null);
      },
      setActiveLogin: (id) => {
        set({ activeLoginId: id });
        return switchSession(id);
      },
      captureLoginSession: (id) => captureSessionFor(id),
      openWith: "ask",
      translateLanguage: "",
      setTranslateLanguage: (code) => set({ translateLanguage: code }),
      setOpenWith: (method) => set({ openWith: method }),
      openWithByApp: {},
      setAppOpenWith: (appId, method) =>
        set((s) => {
          const next = { ...s.openWithByApp };
          if (method) next[appId] = method;
          else delete next[appId];
          return { openWithByApp: next };
        }),
      customScheme: "",
      setCustomScheme: (template) => set({ customScheme: template }),
      downloadPieces: 4,
      setDownloadPieces: (n) => set({ downloadPieces: Math.min(16, Math.max(1, Math.floor(n) || 1)) }),
      downloadSpeedLimitKbps: 0,
      setDownloadSpeedLimit: (kbps) => set({ downloadSpeedLimitKbps: Math.max(0, Math.floor(kbps) || 0) }),
      setAutoPageMax: (pages) => set({ autoPageMax: Math.max(0, Math.floor(pages) || 0) }),
      autoAdvanceDelaySeconds: 2,
      setAutoAdvanceDelaySeconds: (seconds) => set({ autoAdvanceDelaySeconds: seconds }),
      minStarsFilter: 0,
      setMinStarsFilter: (stars) => set({ minStarsFilter: Math.max(0, Math.floor(stars) || 0) }),
      hidePrereleases: false,
      setHidePrereleases: (hide) => set({ hidePrereleases: hide }),
      fileTypeFilter: "all",
      setFileTypeFilter: (filter) => set({ fileTypeFilter: filter }),
      fileTypes: [...DEFAULT_FILE_TYPES],
      addFileType: (raw) => {
        const t = normalizeFileType(raw);
        if (!t) return "Enter a file extension like tipa or .zip (letters and numbers only).";
        if (get().fileTypes.includes(t)) return `.${t} is already in the list.`;
        const next = [...get().fileTypes, t];
        setEnabledFileTypes(next);
        set({ fileTypes: next });
        return null;
      },
      removeFileType: (type) => {
        const cur = get().fileTypes;
        if (!cur.includes(type)) return;
        const next = cur.filter((t) => t !== type);
        setEnabledFileTypes(next);
        set({ fileTypes: next, fileTypeFilter: get().fileTypeFilter === type ? "all" : get().fileTypeFilter });
      },
      autoRemoveDuplicates: true,
      skippedCount: 0,
      scanHistory: [],
      historySkipped: 0,
      scanError: null,
      updatesError: null,
      checkingUpdates: false,
      checkProgress: { done: 0, total: 0 },

      shouldSkipRepoScan: (urlOrRepo) => {
        const key = normalizeGitHubRepoUrl(urlOrRepo);
        const raw = urlOrRepo.trim().toLowerCase();
        const st = get();
        if (st.isLinkAlreadyScanned(urlOrRepo)) return true;
        const app = st.apps.find((a) => a.repo.toLowerCase() === key);
        if (app) return true;
        if (st.releases.some((r) => r.ipaUrl.toLowerCase() === raw)) return true;
        const now = Date.now();
        return st.tracked.some((t) => {
          const a = st.apps.find((x) => x.id === t.appId);
          const last = t.lastCheckedAt ? Date.parse(t.lastCheckedAt) : Number.NaN;
          return a?.repo.toLowerCase() === key && !Number.isNaN(last) && now - last < SCAN_COOLDOWN_MS;
        });
      },

      isLinkAlreadyScanned: (urlOrRepo) => {
        const key = normalizeGitHubRepoUrl(urlOrRepo);
        const hit = get().scanHistory.find((e) => e.normalizedRepo === key || e.url.toLowerCase() === key);
        if (hit) return hit;
        const app = get().apps.find((a) => a.repo.toLowerCase() === key);
        if (!app) return undefined;
        return { id: `app-${app.id}`, url: `https://github.com/${app.repo}`, normalizedRepo: key, scannedAt: get().scanner.lastScanAt ?? new Date(0).toISOString(), status: "ipa_found", appName: app.displayName };
      },

      recordScannedLink: (entry) => {
        const key = normalizeGitHubRepoUrl(entry.normalizedRepo || entry.url);
        const now = new Date().toISOString();
        const next: ScannedLinkEntry = { ...entry, normalizedRepo: key, id: `${key}@${now}`, scannedAt: now };
        set((s) => ({ scanHistory: [next, ...s.scanHistory.filter((e) => e.normalizedRepo !== key)].slice(0, MAX_SCAN_HISTORY) }));
      },

      clearScanHistory: () => set({ scanHistory: [] }),

      removeScanHistoryItem: (idOrUrl) => {
        const key = normalizeGitHubRepoUrl(idOrUrl);
        set((s) => ({ scanHistory: s.scanHistory.filter((e) => e.id !== idOrUrl && e.normalizedRepo !== key) }));
      },

      setToken: (token) => set({ token: token.trim() }),
      setUseToken: (on) => set({ useToken: on }),
      setAutoAdd: (on) => set({ autoAdd: on }),
      setAutoRemoveDuplicates: (enabled) => set({ autoRemoveDuplicates: enabled }),
      setTargetCategory: (category) => set({ targetCategory: category }),

      addCustomCategory: (name) => {
        const clean = name.trim().replace(/\s+/g, " ").slice(0, 32);
        if (!clean) return null;
        const existing = getAllCategories(get().customCategories).find((c) => c.toLowerCase() === clean.toLowerCase());
        if (existing) return existing === "All" ? null : existing;
        set((s) => ({ customCategories: [...s.customCategories, clean] }));
        return clean;
      },

      addSuggestedSearch: (query) => {
        const clean = query.trim().replace(/\s+/g, " ").slice(0, 32);
        if (!clean) return null;
        const existing = [...DEFAULT_SUGGESTED_SEARCHES, ...get().customSuggestedSearches].find(
          (q) => q.toLowerCase() === clean.toLowerCase(),
        );
        if (existing) return existing;
        set((s) => ({ customSuggestedSearches: [...s.customSuggestedSearches, clean] }));
        return clean;
      },

      importSuggestedSearches: (queries, mode) => {
        const defaults = new Set(DEFAULT_SUGGESTED_SEARCHES.map((q) => q.toLowerCase()));
        const base = mode === "replace" ? [] : get().customSuggestedSearches;
        const seen = new Set([...defaults, ...base.map((q) => q.toLowerCase())]);
        const added: string[] = [];
        for (const raw of queries) {
          const clean = raw.trim().replace(/\s+/g, " ").slice(0, 32);
          if (!clean || seen.has(clean.toLowerCase())) continue;
          seen.add(clean.toLowerCase());
          added.push(clean);
        }
        set({ customSuggestedSearches: [...base, ...added] });
        return added.length;
      },

      removeSuggestedSearch: (query) =>
        set((s) => ({ customSuggestedSearches: s.customSuggestedSearches.filter((q) => q !== query) })),

      addCustomTopic: (topic) => {
        const clean = normalizeTopic(topic);
        if (!clean) return null;
        if (getAllTopics(get().customTopics).includes(clean)) return clean;
        set((s) => ({ customTopics: [...s.customTopics, clean] }));
        return clean;
      },

      removeCustomTopic: (topic) => set((s) => ({ customTopics: s.customTopics.filter((t) => t !== topic) })),

      resetTopics: () => set({ customTopics: [] }),

      importTopics: (topics, mode) => {
        const defaults = new Set<string>(DEFAULT_TOPICS);
        const base = mode === "replace" ? [] : get().customTopics;
        const seen = new Set([...defaults, ...base]);
        const added: string[] = [];
        for (const raw of topics) {
          const clean = normalizeTopic(raw);
          if (!clean || seen.has(clean)) continue;
          seen.add(clean);
          added.push(clean);
        }
        set({ customTopics: [...base, ...added] });
        return added.length;
      },

      pinnedTopIds: [],
      hiddenTopIds: [],
      addTopCard: (appId) =>
        set((s) => ({
          pinnedTopIds: s.pinnedTopIds.includes(appId) ? s.pinnedTopIds : [...s.pinnedTopIds, appId],
          hiddenTopIds: s.hiddenTopIds.filter((id) => id !== appId),
        })),
      removeTopCard: (appId) =>
        set((s) => ({
          pinnedTopIds: s.pinnedTopIds.filter((id) => id !== appId),
          hiddenTopIds: s.hiddenTopIds.includes(appId) ? s.hiddenTopIds : [...s.hiddenTopIds, appId],
        })),
      resetTopCards: () => set({ pinnedTopIds: [], hiddenTopIds: [] }),

      scanTopic: async (topic) => runTopicScan(set, get, [topic], 2),

      resetSuggestedSearches: () => set({ customSuggestedSearches: [] }),

      setSourceCards: (source) => {
        if (!source || typeof source !== "object" || typeof source.id !== "string") return;
        const current = get();
        const removed = new Set(Array.isArray(current.removedAppIds) ? current.removedAppIds : []);
        const made = sourceCardsFor(source);
        const keepApps = made.apps.filter((a) => !removed.has(a.id));
        const keepIds = new Set(keepApps.map((a) => a.id));
        const keepReleases = made.releases.filter((r) => keepIds.has(r.appId));
        const keepReleaseIds = new Set(keepReleases.map((r) => r.id));
        const droppedCardIds = made.apps.filter((a) => !keepIds.has(a.id)).map((a) => a.id);
        set((s) => {
          const apps = Array.isArray(s.apps) ? s.apps : [];
          const releases = Array.isArray(s.releases) ? s.releases : [];
          const tracked = Array.isArray(s.tracked) ? s.tracked : [];
          const pinned = Array.isArray(s.pinnedTopIds) ? s.pinnedTopIds : [];
          const hidden = Array.isArray(s.hiddenTopIds) ? s.hiddenTopIds : [];
          const oldIds = new Set(apps.filter((a) => a && a.sourceId === source.id).map((a) => a.id));
          const dropIds = new Set([...oldIds, ...droppedCardIds]);
          const stale = (id: string) => oldIds.has(id) && !keepIds.has(id);
          return {
            apps: [...keepApps, ...apps.filter((a) => a && a.sourceId !== source.id && !keepIds.has(a.id))],
            releases: [...keepReleases, ...releases.filter((r) => r && !dropIds.has(r.appId) && !keepReleaseIds.has(r.id))],
            tracked: tracked.filter((t) => t && !stale(t.appId)),
            pinnedTopIds: pinned.filter((id) => !stale(id)),
            hiddenTopIds: hidden.filter((id) => !stale(id)),
          };
        });
      },

      clearSourceCards: (sourceId) =>
        set((s) => {
          const ids = new Set([...s.apps.filter((a) => a.sourceId === sourceId).map((a) => a.id), ...s.removedAppIds.filter((id) => id.startsWith(`source:${sourceId}:`)), ...s.pinnedTopIds.filter((id) => id.startsWith(`source:${sourceId}:`)), ...s.hiddenTopIds.filter((id) => id.startsWith(`source:${sourceId}:`)), ...s.tracked.filter((t) => t.appId.startsWith(`source:${sourceId}:`)).map((t) => t.appId)]);
          if (ids.size === 0) return {};
          const goneReleaseIds = new Set(s.releases.filter((r) => ids.has(r.appId)).map((r) => r.id));
          return {
            apps: s.apps.filter((a) => !ids.has(a.id)),
            releases: s.releases.filter((r) => !ids.has(r.appId)),
            tracked: s.tracked.filter((t) => !ids.has(t.appId)),
            pinnedTopIds: s.pinnedTopIds.filter((id) => !ids.has(id)),
            hiddenTopIds: s.hiddenTopIds.filter((id) => !ids.has(id)),
            removedAppIds: s.removedAppIds.filter((id) => !ids.has(id)),
            discovered: s.discovered.filter((id) => !goneReleaseIds.has(id)),
          };
        }),

      removeCustomCategory: (name) =>
        set((s) => ({
          customCategories: s.customCategories.filter((c) => c !== name),
          targetCategory: s.targetCategory === name ? null : s.targetCategory,
          apps: s.apps.map((a) => (a.category === name ? { ...a, category: "Utilities" } : a)),
        })),

      setAppCategory: (appId, category) =>
        set((s) => ({ apps: s.apps.map((a) => (a.id === appId ? { ...a, category } : a)) })),

      removeDuplicates: () => {
        const s = get();
        const clean = purgeInvalid(s.apps, s.releases, s.tracked, s.discovered);
        const res = dedupeAll(clean.apps, clean.releases, clean.tracked);
        const total = clean.removed + res.removed;
        if (total > 0) set({ apps: res.apps, releases: res.releases, tracked: res.tracked, discovered: clean.discovered });
        return total;
      },

      removeUnknownSizeCards: () => {
        const s = get();
        const clean = purgeInvalid(s.apps, s.releases, s.tracked, s.discovered);
        const removedCount = clean.removed;
        if (removedCount > 0) {
          set({
            apps: clean.apps,
            releases: clean.releases,
            tracked: clean.tracked,
            discovered: clean.discovered,
            skippedCount: s.skippedCount + removedCount,
          });
        }
        return { removedCount, remainingCount: clean.apps.length };
      },

      removeDeadCards: (deadAppIds) => {
        const ids = new Set(deadAppIds);
        const s = get();
        const removedCount = s.apps.filter((a) => ids.has(a.id)).length;
        if (removedCount === 0) return { removedCount: 0, remainingCount: s.apps.length };
        const goneReleases = new Set(s.releases.filter((r) => ids.has(r.appId)).map((r) => r.id));
        const apps = s.apps.filter((a) => !ids.has(a.id));
        set({
          apps,
          releases: s.releases.filter((r) => !ids.has(r.appId)),
          tracked: s.tracked.filter((t) => !ids.has(t.appId)),
          discovered: s.discovered.filter((d) => !goneReleases.has(d)),
          skippedCount: s.skippedCount + removedCount,
        });
        return { removedCount, remainingCount: apps.length };
      },

      scanAndRemoveDeadLinks: async (onProgress) => {
        const { apps, releases } = get();
        const dead = await findDeadApps(apps, releases, onProgress);
        return get().removeDeadCards(dead);
      },

      removedAppIds: [],
      removeApp: (id) => {
        if (!get().apps.some((a) => a.id === id)) return false;
        set((s) => ({
          apps: s.apps.filter((a) => a.id !== id),
          releases: s.releases.filter((r) => r.appId !== id),
          tracked: s.tracked.filter((t) => t.appId !== id),
          removedAppIds: s.removedAppIds.includes(id) ? s.removedAppIds : [...s.removedAppIds, id],
        }));
        return true;
      },
      toggleTrack: (appId) =>
        set((s) => {
          if (s.tracked.some((t) => t.appId === appId)) {
            return { tracked: s.tracked.filter((t) => t.appId !== appId) };
          }
          const latest = latestRelease(s.releases, appId);
          const tag = latest?.versionTag ?? "";
          return {
            tracked: [
              {
                appId,
                currentVersion: tag,
                latestVersion: tag,
                hasUpdate: false,
                trackedAt: new Date().toISOString(),
                currentPublishedAt: latest?.publishedAt,
              },
              ...s.tracked,
            ],
          };
        }),

      untrack: (appId) => set((s) => ({ tracked: s.tracked.filter((t) => t.appId !== appId) })),

      applyUpdate: (appId) =>
        set((s) => ({
          tracked: s.tracked.map((t) =>
            t.appId === appId
              ? {
                  ...t,
                  currentVersion: t.latestVersion,
                  hasUpdate: false,
                  currentPublishedAt: latestRelease(s.releases, appId)?.publishedAt ?? t.currentPublishedAt,
                }
              : t,
          ),
        })),

      toggleCatalog: (appId) =>
        set((s) => ({ apps: s.apps.map((a) => (a.id === appId ? { ...a, inCatalog: !a.inCatalog } : a)) })),

      ingest: (items, forceAdd = false) => {
        const minStars = get().minStarsFilter;
        const hideBeta = get().hidePrereleases;
        const starred = minStars > 0 ? items.filter((i) => i.app.stars >= minStars) : items;
        const eligible = hideBeta ? starred.map((i) => ({ ...i, releases: i.releases.filter((r) => !isPrerelease(r)) })) : starred;
        const count = filterValidItems(eligible).valid.length;
        // Auto-add saves cards for every selected scan type; the Search type filter only limits the visible list.
        set((s) => mergeScan(s, eligible, forceAdd, s.targetCategory));
        return count;
      },

      addApp: (item) => {
        if (filterValidItems([item]).valid.length === 0) {
          set((s) => mergeScan(s, [item]));
          return false;
        }
        const exists = get().apps.some((a) => a.id === item.app.id);
        set((s) => mergeScan(s, [item], true, s.targetCategory));
        return !exists;
      },

      importCatalog: (items) => set((s) => mergeScan(s, items, true, null)),

      addAll: (items) => {
        const count = filterValidItems(items).valid.length;
        set((s) => mergeScan(s, items, true, s.targetCategory));
        return count;
      },

      scanRepo: async (fullName) => {
        set((s) => ({ scanError: null, scanner: { ...s.scanner, isScanning: true } }));
        try {
          const item = await scanRepository(fullName, activeToken(get()) || undefined);
          get().recordScannedLink(historyEntryFor(item));
          if (filterValidItems([item]).valid.length === 0) {
            set((s) => mergeScan(s, [item]));
            throw new Error(`Skipped ${item.app.repo}: no .ipa release with a known file size.`);
          }
          set((s) => mergeScan(s, [item]));
          return item;
        } catch (error) {
          logGithubError("Repo scan failed", error);
          get().recordScannedLink({ url: `https://github.com/${fullName}`, normalizedRepo: fullName.toLowerCase(), status: failureHistoryStatus(error) });
          const message = error instanceof Error ? error.message : "Scan failed.";
          set({ scanError: message });
          throw error;
        } finally {
          set((s) => ({ scanner: { ...s.scanner, isScanning: false } }));
        }
      },

      deepScan: async () => {
        const depth = get().scanDepth;
        setReleaseDepth(depth.releasesPerRepo);
        return runTopicScan(set, get, getAllTopics(get().customTopics).slice(0, depth.topics), depth.pagesPerTopic);
      },

      checkUpdates: async () => {
        if (get().checkingUpdates) return 0;
        const token = activeToken(get()) || undefined;
        const state = get();
        const safeApps = Array.isArray(state.apps) ? state.apps.filter((a) => a && typeof a === "object" && typeof a.id === "string") : [];
        const safeReleases = Array.isArray(state.releases) ? state.releases.filter((r) => r && typeof r === "object" && typeof r.appId === "string") : [];
        const all = autoTrack(state.tracked, safeApps, safeReleases);
        const now = Date.now();
        const sourceCardIds = new Set(safeApps.filter((a) => a.sourceId).map((a) => a.id));
        const targets = all.filter((t) => {
          if (!t || typeof t.appId !== "string" || sourceCardIds.has(t.appId)) return false;
          const last = typeof t.lastCheckedAt === "string" && t.lastCheckedAt ? Date.parse(t.lastCheckedAt) : Number.NaN;
          return Number.isNaN(last) || now - last >= SCAN_COOLDOWN_MS || last > now;
        });
        if (targets.length === 0) {
          set({ tracked: all, updatesError: null, checkProgress: { done: 0, total: 0 } });
          addLog("info", "Update scan skipped: every tracked app was checked in the last 24 hours.");
          return 0;
        }
        const startedAt = Date.now();
        const appById = new Map(safeApps.map((a) => [a.id, a]));
        set({ checkingUpdates: true, updatesError: null, tracked: all, checkProgress: { done: 0, total: targets.length } });
        addLog("info", `Update scan started for ${targets.length} tracked apps.`);
        let failure: string | null = null;
        let stopped = false;
        let cursor = 0;
        let done = 0;
        let failed = 0;
        let updated = 0;

        interface Outcome {
          appId: string;
          repo: string;
          checkedAt: string;
          rels?: IpaRelease[];
          error?: string;
          rateLimited?: boolean;
        }
        let pending: Outcome[] = [];
        const verbose = targets.length <= UPDATE_LOG_LIMIT;
        let loggedErrors = 0;
        let loggedUpdates = 0;

        const apply = (batch: Outcome[]): void => {
          if (batch.length === 0) return;
          set((s) => {
            const withRels = batch.filter((o) => Array.isArray(o.rels));
            let releases = Array.isArray(s.releases) ? s.releases.filter((r) => r && typeof r === "object" && typeof r.id === "string") : [];
            if (withRels.length > 0) {
              releases = [...releases];
              const indexById = new Map(releases.map((r, i) => [r.id, i]));
              for (const o of withRels) {
                for (const r of o.rels ?? []) {
                  if (!r || typeof r !== "object" || typeof r.id !== "string") continue;
                  const i = indexById.get(r.id);
                  if (i !== undefined) releases[i] = r;
                  else {
                    indexById.set(r.id, releases.length);
                    releases.push(r);
                  }
                }
              }
            }
            const byApp = new Map<string, Outcome>();
            for (const o of batch) byApp.set(o.appId, o);
            const tracked = (Array.isArray(s.tracked) ? s.tracked : []).filter((x) => x && typeof x === "object" && typeof x.appId === "string").map((x) => {
              const o = byApp.get(x.appId);
              // A rate limit or token problem leaves the app unchecked, so the next scan tries it again.
              if (!o || o.rateLimited) return x;
              if (!Array.isArray(o.rels)) return { ...x, lastCheckedAt: o.checkedAt };
              const latest = latestRelease(releases, x.appId);
              if (!latest) return { ...x, lastCheckedAt: o.checkedAt };
              const currentVersion = typeof x.currentVersion === "string" ? x.currentVersion : "";
              return {
                ...x,
                currentVersion,
                latestVersion: typeof latest.versionTag === "string" ? latest.versionTag : currentVersion,
                hasUpdate: isNewerRelease(latest, { version: currentVersion, publishedAt: x.currentPublishedAt }),
                lastCheckedAt: o.checkedAt,
              };
            });
            const total = Number.isFinite(s.checkProgress?.total) ? s.checkProgress.total : 0;
            const doneNow = Number.isFinite(s.checkProgress?.done) ? s.checkProgress.done : 0;
            return {
              releases,
              tracked,
              checkProgress: { done: Math.min(total, doneNow + batch.length), total },
            };
          });
          const state = get();
          for (const o of batch) {
            const t = state.tracked.find((x) => x.appId === o.appId);
            if (o.rateLimited) {
              if (loggedErrors < UPDATE_LOG_LIMIT) addLog("error", `${o.repo}: rate limit — ${o.error ?? "try again later"}`);
              loggedErrors += 1;
            } else if (o.error) {
              if (loggedErrors < UPDATE_LOG_LIMIT) addLog("warn", `${o.repo}: check failed — ${o.error}`);
              loggedErrors += 1;
            } else if (t?.hasUpdate && t.latestVersion !== t.currentVersion) {
              updated += 1;
              if (loggedUpdates < UPDATE_LOG_LIMIT) addLog("ok", `${o.repo}: update available ${t.currentVersion || "—"} → ${t.latestVersion}`);
              loggedUpdates += 1;
            } else if (verbose) {
              addLog("info", `${o.repo}: up to date${t?.latestVersion ? ` (${t.latestVersion})` : ""}`);
            }
          }
        };

        const flush = async (): Promise<void> => {
          if (pending.length === 0) return;
          const batch = pending;
          pending = [];
          apply(batch);
        };

        const worker = async () => {
          while (!stopped && cursor < targets.length) {
            const t = targets[cursor];
            cursor += 1;
            const app = appById.get(t.appId);
            const checkedAt = new Date().toISOString();
            if (!app) {
              pending.push({ appId: t.appId, repo: t.appId, checkedAt, error: "app not found in catalog" });
              failed += 1;
              done += 1;
            } else if (typeof app.repo !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(app.repo.trim())) {
              pending.push({ appId: t.appId, repo: typeof app.repo === "string" && app.repo ? app.repo : t.appId, checkedAt, error: "invalid repository name" });
              failed += 1;
              done += 1;
            } else {
              try {
                const rels = await fetchIpaReleases(app.repo.trim(), app.id, token, {
                  maxTags: 1,
                  releasesPerPage: UPDATE_RELEASES_PER_PAGE,
                });
                pending.push({ appId: t.appId, repo: app.repo, rels: Array.isArray(rels) ? rels : [], checkedAt });
                done += 1;
              } catch (error) {
                const message = error instanceof Error ? error.message : "unknown error";
                // Missing repos and network hiccups leave the app unverified; only rate/token problems stop the scan.
                if (isRateLimitError(error)) {
                  pending.push({ appId: t.appId, repo: app.repo, checkedAt, rateLimited: true, error: message });
                  failure = failure ?? message;
                  stopped = true;
                } else {
                  pending.push({ appId: t.appId, repo: app.repo, checkedAt, error: message });
                }
                failed += 1;
                done += 1;
              }
            }
            if (pending.length >= UPDATE_BATCH) await flush();
          }
        };

        try {
          await Promise.all(Array.from({ length: UPDATE_CONCURRENCY }, () => worker()));
        } finally {
          await flush();
          const secs = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          addLog(
            failure ? "warn" : "info",
            `Update scan finished: ${done} checked, ${updated} with updates, ${failed} failed, ${secs} s${failure ? ` — stopped: ${failure}` : ""}.`,
          );
          set({ checkingUpdates: false, updatesError: failure });
        }
        return targets.length;
      },

      refreshIndex: async () => {
        const token = activeToken(get()) || undefined;
        const repos = get().apps
          .filter((a) => !a.sourceId && (a.isFeatured || (a.inCatalog && !isRepoIcon(a.iconUrl))))
          .map((a) => a.repo);
        const results = await Promise.allSettled(repos.map((r) => scanRepository(r, token)));
        const items = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
        if (items.length === 0) {
          const failed = results.find((r) => r.status === "rejected");
          if (failed && failed.status === "rejected" && isRateLimitError(failed.reason)) throw failed.reason;
          return;
        }
        set((s) => mergeScan(s, items));
      },
    }),
    {
      name: "app-storage",
      storage: appStorage(),
      partialize: (s) => ({
        apps: s.apps,
        releases: s.releases,
        tracked: s.tracked,
        scanner: { ...s.scanner, isScanning: false },
        discovered: s.discovered,
        token: s.token,
        useToken: s.useToken,
        autoAdd: s.autoAdd,
        autoAddedCount: s.autoAddedCount,
        skippedCount: s.skippedCount,
        scanHistory: s.scanHistory,
        customCategories: s.customCategories,
        customSuggestedSearches: s.customSuggestedSearches,
        customTopics: s.customTopics,
        pinnedTopIds: s.pinnedTopIds,
        hiddenTopIds: s.hiddenTopIds,
        autoRemoveDuplicates: s.autoRemoveDuplicates,
        fileTypeFilter: s.fileTypeFilter,
        fileTypes: s.fileTypes,
        removedAppIds: s.removedAppIds,
        autoPage: s.autoPage,
        autoPageMax: s.autoPageMax,
        depthPreset: s.depthPreset,
        scanDepth: s.scanDepth,
        savedLogins: s.savedLogins,
        activeLoginId: s.activeLoginId,
        openWith: s.openWith,
        translateLanguage: s.translateLanguage,
        openWithByApp: s.openWithByApp,
        customScheme: s.customScheme,
        downloadPieces: s.downloadPieces,
        downloadSpeedLimitKbps: s.downloadSpeedLimitKbps,
        autoAdvanceDelaySeconds: s.autoAdvanceDelaySeconds,
        minStarsFilter: s.minStarsFilter,
        hidePrereleases: s.hidePrereleases,
      }),
      merge: (persisted, current) => {
        const saved = (persisted && typeof persisted === "object" ? persisted : {}) as Partial<AppState>;
        const strArray = (value: unknown): string[] => (Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []);
        const rawTypes = strArray(saved.fileTypes);
        const savedTypes = rawTypes.length > 0 ? rawTypes : [...DEFAULT_FILE_TYPES];
        setEnabledFileTypes(savedTypes);
        setReleaseDepth(clampDepth(saved.scanDepth ?? DEFAULT_DEPTH).releasesPerRepo);
        const custom = strArray(saved.customCategories);
        const rawApps = Array.isArray(saved.apps) ? saved.apps : current.apps;
        const apps: IndexedApp[] = (Array.isArray(rawApps) ? rawApps : [])
          .filter((a): a is IndexedApp => !!a && typeof a === "object")
          .map((a) => ({
            ...a,
            id: typeof a.id === "string" ? a.id : "",
            name: typeof a.name === "string" ? a.name : "",
            displayName: typeof a.displayName === "string" ? a.displayName : typeof a.name === "string" ? a.name : "",
            tagline: typeof a.tagline === "string" ? a.tagline : "",
            repo: typeof a.repo === "string" ? a.repo : "",
            category: normalizeCategory(typeof a.category === "string" ? a.category : "", custom),
            stars: typeof a.stars === "number" && Number.isFinite(a.stars) ? a.stars : 0,
            iconUrl: typeof a.iconUrl === "string" ? a.iconUrl : "",
            iconColors: Array.isArray(a.iconColors) && a.iconColors.length >= 2 && typeof a.iconColors[0] === "string" && typeof a.iconColors[1] === "string" ? [a.iconColors[0], a.iconColors[1]] as [string, string] : ["#5E5CE6", "#0A84FF"],
            glyph: typeof a.glyph === "string" ? a.glyph : "cube",
            description: typeof a.description === "string" ? a.description : "",
            isFeatured: a.isFeatured === true,
            rank: typeof a.rank === "number" && Number.isFinite(a.rank) ? a.rank : 0,
            license: typeof a.license === "string" ? a.license : "",
            minIos: typeof a.minIos === "string" ? a.minIos : "",
            inCatalog: a.inCatalog === true,
            sourceId: typeof a.sourceId === "string" ? a.sourceId : undefined,
            sourceAppId: typeof a.sourceAppId === "string" ? a.sourceAppId : undefined,
          }));
        const savedApps = Array.isArray(saved.apps) ? saved.apps.filter((a) => a && typeof a === "object" && typeof a.id === "string") : [];
        const removedIds = new Set(strArray(saved.removedAppIds));
        const missingManga = SEED_APPS.filter((a) => SEED_MANGA_IDS.includes(a.id) && !removedIds.has(a.id) && !savedApps.some((x) => x.id === a.id));
        if (missingManga.length > 0) apps.push(...missingManga);
        const rawReleases = Array.isArray(saved.releases) ? saved.releases : current.releases;
        const safeReleases: IpaRelease[] = (Array.isArray(rawReleases) ? rawReleases : [])
          .filter((r): r is IpaRelease => !!r && typeof r === "object" && typeof r.id === "string" && typeof r.appId === "string")
          .map((r) => ({
            ...r,
            versionTag: typeof r.versionTag === "string" ? r.versionTag : "",
            ipaName: typeof r.ipaName === "string" ? r.ipaName : "",
            ipaUrl: typeof r.ipaUrl === "string" ? r.ipaUrl : "",
            releaseUrl: typeof r.releaseUrl === "string" ? r.releaseUrl : "",
            fileSizeBytes: typeof r.fileSizeBytes === "number" && Number.isFinite(r.fileSizeBytes) ? r.fileSizeBytes : 0,
            fileSizeFormatted: typeof r.fileSizeFormatted === "string" ? r.fileSizeFormatted : "0.0 MB",
            downloadCount: typeof r.downloadCount === "number" && Number.isFinite(r.downloadCount) ? r.downloadCount : 0,
            publishedAt: typeof r.publishedAt === "string" ? r.publishedAt : "",
            body: typeof r.body === "string" ? r.body : "",
            sha256: typeof r.sha256 === "string" ? r.sha256 : "",
          }));
        const allReleases = [
          ...safeReleases,
          ...createSeedReleases().filter(
            (r) => SEED_MANGA_IDS.includes(r.appId) && !removedIds.has(r.appId) && !safeReleases.some((x) => x.id === r.id),
          ),
        ];
        const isClip = (id: string) => id.toLowerCase().split("@")[0] === "clip-app-clip";
        const noClip = apps.filter((a) => a.id && !isClip(a.id) && a.repo.toLowerCase() !== "clip-app/clip");
        const noClipIds = new Set(noClip.map((a) => a.id));
        const clipFreeReleases = allReleases.filter((r) => noClipIds.has(r.appId));
        const clean = purgeInvalid(dedupeApps(noClip), clipFreeReleases, Array.isArray(saved.tracked) ? saved.tracked : current.tracked, strArray(saved.discovered));
        const pinned = strArray(saved.pinnedTopIds);
        const hidden = strArray(saved.hiddenTopIds);
        const fileTypeFilter = typeof saved.fileTypeFilter === "string" ? saved.fileTypeFilter : "all";
        return {
          ...current,
          ...saved,
          openWith: sanitizeOpenPreference(saved.openWith),
          openWithByApp: sanitizeOpenWithByApp(saved.openWithByApp),
          fileTypes: savedTypes,
          fileTypeFilter: fileTypeFilter !== "all" && !savedTypes.includes(fileTypeFilter) ? "all" : fileTypeFilter,
          apps: clean.apps,
          releases: clean.releases,
          discovered: clean.discovered,
          removedAppIds: strArray(saved.removedAppIds),
          pinnedTopIds: pinned,
          hiddenTopIds: hidden,
          customCategories: custom,
          customSuggestedSearches: strArray(saved.customSuggestedSearches),
          customTopics: strArray(saved.customTopics),
          scanHistory: Array.isArray(saved.scanHistory) ? saved.scanHistory.filter((e) => e && typeof e === "object" && typeof e.normalizedRepo === "string") : current.scanHistory,
          tracked: autoTrack(clean.tracked, clean.apps, clean.releases),
        };
      },
      onRehydrateStorage: trackLoading,
    },
  ),
);

setTokenProvider(() => activeToken(useAppStore.getState()));
void useAppStore.persist.onFinishHydration((st) => void restoreSession(st.activeLoginId));
if (useAppStore.persist.hasHydrated()) void restoreSession(useAppStore.getState().activeLoginId);

export const retryLoading = () => {
  if (useStorageStatus.getState().phase === "error") void useAppStore.persist.rehydrate();
};

export const retrySaving = () => useAppStore.setState({});
