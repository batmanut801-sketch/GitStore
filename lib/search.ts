import { isPrerelease, releaseFileType } from "@/lib/file-types";
import { GitHubError, isRateLimitError, logGithubError, scanRepository, scanRepositoryAuto, searchRepositories } from "@/lib/github";
import { MAX_SEARCH_PAGES } from "@/lib/search-limits";
import { filterValidItems } from "@/lib/ipa-validation";
import { fetchSearchPageRepos } from "@/lib/github-html";
import { fallbackPageCount, fallbackScanItems } from "@/lib/fallback-catalog";
import { historyEntryFor, useAppStore } from "@/store/useAppStore";
import type { ScanItem } from "@/store/types";
import type { AppWithRelease } from "@/lib/hooks";

export interface SearchHit extends AppWithRelease {
  score: number;
  matched: number;
}

const STOPWORDS = new Set(["a", "an", "the", "for", "and", "of", "to", "app", "apps", "ipa"]);

/** Query words that should also try related catalog vocabulary. */
const SYNONYMS: Record<string, string[]> = {
  virtual: ["vm", "utm", "virtualization", "qemu"],
  vm: ["virtual", "utm", "qemu"],
  emu: ["emulator", "emulators", "emulation"],
  side: ["sideload", "sideloading", "altstore"],
  jail: ["jailbreak", "trollstore", "tweak"],
  retro: ["emulator", "emulators", "nes", "snes", "gba"],
  game: ["games", "gaming", "emulator"],
  store: ["altstore", "trollstore", "sideload"],
};

export const tokenize = (query: string): string[] =>
  query
    .toLowerCase()
    .split(/[^a-z0-9.+#]+/)
    .filter((t) => t.length > 0 && !STOPWORDS.has(t));

const normalize = (text: string): string => text.toLowerCase().replace(/[-_/]+/g, " ");

interface Field {
  text: string;
  weight: number;
}

const fieldsOf = ({ app, release }: AppWithRelease): Field[] => [
  { text: normalize(app.displayName), weight: 10 },
  { text: normalize(app.name), weight: 9 },
  { text: normalize(app.repo), weight: 6 },
  { text: normalize(app.category), weight: 5 },
  { text: normalize(app.tagline), weight: 4 },
  { text: normalize(app.description), weight: 2 },
  { text: normalize(app.whatsNew ?? ""), weight: 1 },
  { text: normalize(`${release?.ipaName ?? ""} ${release?.versionTag ?? ""} ${release ? releaseFileType(release) : ""}`), weight: 3 },
  { text: normalize(`${app.license} ${app.glyph}`), weight: 1 },
];

const scoreToken = (fields: Field[], token: string): number => {
  let best = 0;
  for (const f of fields) {
    const idx = f.text.indexOf(token);
    if (idx < 0) continue;
    const wordStart = idx === 0 || f.text[idx - 1] === " ";
    const exactWord = wordStart && (idx + token.length === f.text.length || f.text[idx + token.length] === " ");
    const s = f.weight * (exactWord ? 3 : wordStart ? 2 : 1);
    if (s > best) best = s;
  }
  return best;
};

export function searchCatalog(catalog: AppWithRelease[], query: string): SearchHit[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  const hits: SearchHit[] = [];
  for (const item of catalog) {
    const fields = fieldsOf(item);
    let score = 0;
    let matched = 0;
    for (const token of tokens) {
      let s = scoreToken(fields, token);
      if (s === 0) {
        const alt = SYNONYMS[token] ?? Object.entries(SYNONYMS).find(([k]) => token.length >= 3 && k.startsWith(token))?.[1] ?? [];
        s = Math.max(0, ...alt.map((a) => scoreToken(fields, a) * 0.6));
      }
      if (s > 0) {
        matched += 1;
        score += s;
      }
    }
    if (matched > 0) hits.push({ ...item, score: score + (matched === tokens.length ? 50 : 0), matched });
  }
  return hits.sort((a, b) => b.score - a.score || b.app.stars - a.app.stars);
}

export interface BackgroundSearchResult {
  found: number;
  scanned: number;
  /** Repos not queried because they were already scanned or in the catalog. */
  skippedAlreadyScannedCount: number;
  /** Set when GitHub refused further requests; results found so far are kept. */
  limited: "rate" | "auth" | null;
  message: string | null;
  /** Set for any other failure that stopped the search. */
  error: string | null;
}

export interface BackgroundSearchProgress {
  page: number;
  scanned: number;
  skippedAlreadyScannedCount: number;
  found: number;
  done: boolean;
}

interface BackgroundSearchOptions {
  term: string;
  token?: string;
  signal: { cancelled: boolean };
  maxPages: number;
  /** Manual searches also query repository topics for every term. */
  deep?: boolean;
  onProgress: (p: BackgroundSearchProgress) => void;
  /** App ids of repositories confirmed to carry an .ipa release. */
  onFound: (appIds: string[]) => void;
}

/** GitHub is searched remotely only for terms of at least this many characters. */
export const MIN_REMOTE_QUERY = 3;
/** Per search page, at most this many repos get a release lookup; the rest use search metadata alone. */
const MAX_RELEASE_CHECKS = 3;
const RELEASE_CHECK_DELAY_MS = 400;

const skipScanned = (name: string): boolean => useAppStore.getState().shouldSkipRepoScan(name);

const recordOk = (item: ScanItem): void => useAppStore.getState().recordScannedLink(historyEntryFor(item));

/** Rate limits are retried later; any other failure (e.g. 404) is remembered so it is never queried again. */
const recordFail = (name: string, err: unknown): void => {
  if (isRateLimitError(err)) return;
  useAppStore.getState().recordScannedLink({ url: `https://github.com/${name}`, normalizedRepo: name.toLowerCase(), status: "error" });
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Searches GitHub page after page in the background, inspects each repository's
 * releases for .ipa assets and adds the ones found to the store as it goes.
 * Throws a GitHubError when GitHub refuses; apps found so far are kept.
 */
export async function runBackgroundSearch(opts: BackgroundSearchOptions): Promise<BackgroundSearchResult> {
  const { term, token, signal, maxPages, deep, onProgress, onFound } = opts;
  const seen = new Set<string>();
  const topicLike = /^(topic:)?[a-z0-9-]+$/i.test(term.trim());
  const strategies: ("text" | "topic")[] = topicLike || deep ? ["text", "topic"] : ["text"];
  let found = 0;
  let scanned = 0;
  let already = 0;
  const finish = (err: unknown): BackgroundSearchResult => {
    if (err === null) return { found, scanned, skippedAlreadyScannedCount: already, limited: null, message: null, error: null };
    logGithubError("Background search stopped", err);
    if (err instanceof GitHubError) return { found, scanned, skippedAlreadyScannedCount: already, limited: null, message: null, error: null };
    const message = err instanceof Error ? err.message : "GitHub search failed.";
    return { found, scanned, skippedAlreadyScannedCount: already, limited: null, message: null, error: message };
  };
  try {
    const seeded = fallbackScanItems(term);
    if (seeded.length > 0) {
      useAppStore.getState().ingest(seeded, true);
      found += seeded.length;
      onFound(seeded.map((i) => i.app.id));
    }
    for (const mode of strategies) {
      for (let page = 1; page <= maxPages; page++) {
        if (signal.cancelled) return finish(null);
        let items: Awaited<ReturnType<typeof searchRepositories>>["items"];
        let hasMore: boolean;
        try {
          ({ items, hasMore } = await searchRepositories(term.replace(/^topic:/i, ""), token, page, mode, useAppStore.getState().minStarsFilter));
        } catch (err) {
          if (!useAppStore.getState().autoAdd || mode === "topic") throw err;
          logGithubError("API search refused, using GitHub pages", err);
          const web = await fetchSearchPageRepos(term, page);
          const checked: ScanItem[] = [];
          const todo = web.repos.filter((n) => {
            const dup = seen.has(n) || skipScanned(n);
            if (dup && !seen.has(n)) already += 1;
            seen.add(n);
            return !dup;
          });
          for (let k = 0; k < Math.min(todo.length, MAX_RELEASE_CHECKS); k += 1) {
            if (signal.cancelled) return finish(null);
            if (k > 0) await sleep(RELEASE_CHECK_DELAY_MS);
            try {
              const it = await scanRepositoryAuto(todo[k], token, term);
              checked.push(it);
              recordOk(it);
            } catch (e2) {
              logGithubError("Repo scan failed", e2);
              recordFail(todo[k], e2);
            }
          }
          scanned += web.repos.length;
          found += useAppStore.getState().ingest(checked, true);
          onFound(filterValidItems(checked, useAppStore.getState().fileTypeFilter).valid.filter((i) => !useAppStore.getState().hidePrereleases || i.releases.some((r) => !isPrerelease(r))).map((i) => i.app.id));
          onProgress({ page, scanned, skippedAlreadyScannedCount: already, found, done: false });
          if (!web.hasMore) break;
          continue;
        }
        const fresh = items.filter((r) => !r.archived && !seen.has(r.full_name));
        for (const r of fresh) seen.add(r.full_name);
        const ok: ScanItem[] = [];
        let authFailure: unknown = null;
        let checks = 0;
        for (const r of fresh) {
          if (signal.cancelled) return finish(null);
          if (skipScanned(r.full_name)) {
            already += 1;
            continue;
          }
          if (checks < MAX_RELEASE_CHECKS && !authFailure) {
            if (checks > 0) await sleep(RELEASE_CHECK_DELAY_MS);
            checks += 1;
            try {
              const item = await scanRepository(r.full_name, token, r, term);
              ok.push(item);
              recordOk(item);
            } catch (e) {
              if (isRateLimitError(e)) authFailure = e;
              else {
                logGithubError("Repo scan failed", e);
                recordFail(r.full_name, e);
              }
            }
          }
        }
        scanned += fresh.length;
        found += useAppStore.getState().ingest(ok, deep === true);
        onFound(filterValidItems(ok, useAppStore.getState().fileTypeFilter).valid.filter((i2) => !useAppStore.getState().hidePrereleases || i2.releases.some((r) => !isPrerelease(r))).map((i2) => i2.app.id));
        if (authFailure) throw authFailure;
        onProgress({ page, scanned, skippedAlreadyScannedCount: already, found, done: false });
        if (!hasMore) break;
      }
    }
  } catch (err) {
    onProgress({ page: 0, scanned, skippedAlreadyScannedCount: already, found, done: true });
    return finish(err);
  }
  onProgress({ page: maxPages, scanned, skippedAlreadyScannedCount: already, found, done: true });
  return finish(null);
}

export interface ManualPageResult {
  page: number;
  /** App ids of repositories on this page that carry an .ipa release. */
  appIds: string[];
  scanned: number;
  /** Repos on this page not queried because they were already scanned or in the catalog. */
  skippedAlreadyScannedCount: number;
  hasMore: boolean;
  limited: "rate" | "auth" | null;
  message: string | null;
  error: string | null;
}

interface ManualPageOptions {
  term: string;
  page: number;
  token?: string;
  signal: { cancelled: boolean };
  onProgress?: (scanned: number, total: number) => void;
}

/**
 * Manual search for one GitHub results page: repositories matching the term in text and
 * topics are scanned for .ipa releases and every one found is added to the catalog.
 */
export async function runManualPage(opts: ManualPageOptions): Promise<ManualPageResult> {
  const { term, page, token, signal, onProgress } = opts;
  const out: ManualPageResult = { page, appIds: [], scanned: 0, skippedAlreadyScannedCount: 0, hasMore: false, limited: null, message: null, error: null };
  const seeded = fallbackScanItems(term, page);
  const catalogMore = page < fallbackPageCount(term);
  out.hasMore = catalogMore;
  if (seeded.length > 0) {
    useAppStore.getState().ingest(seeded, true);
    out.appIds.push(...seeded.map((i) => i.app.id));
  }
  try {
    let names: string[] = [];
    if (token?.trim()) {
      try {
        const res = await searchRepositories(term.replace(/^topic:/i, ""), token, page, "text", useAppStore.getState().minStarsFilter);
        names = res.items.filter((r) => !r.archived).map((r) => r.full_name);
        out.hasMore = res.hasMore || catalogMore;
      } catch (err) {
        if (!isRateLimitError(err)) throw err;
        logGithubError("API search refused, using GitHub pages", err);
      }
    }
    if (names.length === 0) {
      const res = await fetchSearchPageRepos(term, page);
      names = res.repos;
      out.hasMore = res.hasMore || catalogMore;
      if (res.error) {
        out.hasMore = catalogMore || page < MAX_SEARCH_PAGES;
        if (res.error === "rate_limited") {
          out.limited = "rate";
          out.message = res.message ?? "GitHub rate limit reached.";
        }
        return out;
      }
    }
    const ok: ScanItem[] = [];
    let checks = 0;
    for (let i = 0; i < names.length; i += 1) {
      if (signal.cancelled) return out;
      const name = names[i];
      if (skipScanned(name)) {
        out.skippedAlreadyScannedCount += 1;
      } else if (checks < MAX_RELEASE_CHECKS) {
        if (checks > 0) await sleep(RELEASE_CHECK_DELAY_MS);
        checks += 1;
        try {
          const item = await scanRepositoryAuto(name, token, term);
          ok.push(item);
          recordOk(item);
        } catch (e) {
          logGithubError("Repo scan failed", e);
          recordFail(name, e);
          if (isRateLimitError(e)) {
            out.limited = "rate";
            out.message = "GitHub rate limit reached.";
            break;
          }
        }
      }
      out.scanned += 1;
      onProgress?.(out.scanned, names.length);
    }
    useAppStore.getState().ingest(ok, true);
    for (const x of filterValidItems(ok, useAppStore.getState().fileTypeFilter).valid) if (!out.appIds.includes(x.app.id)) out.appIds.push(x.app.id);
  } catch (err) {
    logGithubError("Manual page search failed", err);
    if (isRateLimitError(err)) {
      out.limited = "rate";
      out.message = "GitHub rate limit reached.";
    }
    if (err instanceof GitHubError) {
      out.hasMore = catalogMore || page < MAX_SEARCH_PAGES;
      return out;
    }
    out.hasMore = catalogMore || page < MAX_SEARCH_PAGES;
    out.error = out.appIds.length > 0 ? null : err instanceof Error ? err.message : "GitHub search failed.";
  }
  return out;
}
