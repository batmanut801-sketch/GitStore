import { CATEGORIES, CATEGORY_META, inferCategory } from "@/lib/categories";
import { fileTypeMeta } from "@/lib/file-types";
import { extractStoreLinks } from "@/lib/store-links";
import { extractFileLinks, tagsWithFilesFor } from "@/lib/scan-depth";
import { fileTypeFromName, getEnabledFileTypes, releaseId } from "@/lib/file-types";
import { cleanMarkdown, formatBytes } from "@/lib/format";
import { findRepoIcon } from "@/lib/repo-icon";
import { scanRepositoryHtml } from "@/lib/github-html";
import { hasGithubSession } from "@/lib/session";
import { GitHubError, NETWORK_MESSAGE } from "@/lib/github-errors";
import { addLog } from "@/lib/activity-log";
import { useGithubStatus } from "@/store/useGithubStatus";
import type { Category, IndexedApp, IpaRelease, ScanItem } from "@/store/types";

export { GitHubError };

const API = "https://api.github.com";

interface GhRepo {
  full_name: string;
  name: string;
  owner: { login: string };
  stargazers_count: number;
  description: string | null;
  license: { spdx_id: string | null } | null;
  html_url: string;
  topics?: string[];
  archived?: boolean;
  homepage?: string | null;
}

interface GhAsset {
  name: string;
  size: number;
  download_count: number;
  browser_download_url: string;
  digest?: string | null;
}

interface GhRelease {
  tag_name: string;
  name: string | null;
  body: string | null;
  published_at: string | null;
  created_at: string;
  html_url: string;
  draft: boolean;
  prerelease?: boolean;
  assets: GhAsset[];
}

let releaseDepth = 30;

/** Releases read per repository; the store keeps this in step with the person's depth setting. */
export const setReleaseDepth = (n: number): void => {
  releaseDepth = Math.min(100, Math.max(5, Math.floor(n) || 30));
};
export const getReleaseDepth = (): number => releaseDepth;

let tokenProvider: () => string = () => "";

/** The store registers how to read the saved token, so every request can fall back to it. */
export const setTokenProvider = (fn: () => string): void => {
  tokenProvider = fn;
};

/** Responses to search and release reads are reused for 30 minutes, costing no quota. */
export const CACHE_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;
const responseCache = new Map<string, { at: number; data: unknown }>();
const inFlight = new Map<string, Promise<unknown>>();

const ghFetchCached = async <T>(path: string, explicitToken?: string): Promise<T> => {
  const hit = responseCache.get(path);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.data as T;
  const pending = inFlight.get(path);
  if (pending) return pending as Promise<T>;
  const request = ghFetch<T>(path, explicitToken)
    .then((data) => {
      if (responseCache.size >= MAX_CACHE_ENTRIES) {
        const oldest = responseCache.keys().next().value;
        if (oldest !== undefined) responseCache.delete(oldest);
      }
      responseCache.set(path, { at: Date.now(), data });
      return data;
    })
    .finally(() => inFlight.delete(path));
  inFlight.set(path, request);
  return request;
};

/** A request that gets no answer in this time fails instead of holding a scan up. */
const REQUEST_TIMEOUT_MS = 20000;

const ghFetch = async <T>(path: string, explicitToken?: string): Promise<T> => {
  const token = explicitToken?.trim() || tokenProvider().trim() || undefined;
  const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, { headers, signal: ctrl.signal });
  } catch (error) {
    const timedOut = ctrl.signal.aborted;
    const detail = timedOut ? "no answer in 20 s" : error instanceof Error ? error.message : "network error";
    console.warn("GitHub request failed", detail);
    addLog("warn", `GitHub request failed (${path.split("?")[0]}): ${detail}`);
    throw new GitHubError(timedOut ? "GitHub did not answer in time." : NETWORK_MESSAGE, 0, "network");
  } finally {
    clearTimeout(timer);
  }
  const limit = Number(res.headers.get("x-ratelimit-limit"));
  const remaining = Number(res.headers.get("x-ratelimit-remaining"));
  const reset = Number(res.headers.get("x-ratelimit-reset"));
  if (res.headers.get("x-ratelimit-limit")) {
    useGithubStatus.setState({
      limit,
      remaining,
      resetAt: reset ? reset * 1000 : null,
      problem: null,
    });
  }
  if (!res.ok) {
    if (res.status === 401) {
      useGithubStatus.setState({ problem: "auth" });
      throw new GitHubError("GitHub rejected your access token. Update or clear it.", 401, "auth");
    }
    if (res.status === 403 || res.status === 429) {
      useGithubStatus.setState({ problem: "rate" });
      throw new GitHubError(
        token
          ? "GitHub rate limit or permission error. Wait a bit, or check your token."
          : "GitHub rate limit reached (60 requests/hr without a token). Add a personal access token.",
        res.status,
        "rate",
      );
    }
    if (res.status === 404) throw new GitHubError("Repository not found on GitHub.", 404);
    throw new GitHubError(`GitHub returned an error (${res.status}).`, res.status);
  }
  try {
    const data: unknown = await res.json();
    if (data === null || typeof data !== "object") throw new Error("Unexpected JSON shape");
    return data as T;
  } catch {
    throw new GitHubError("GitHub returned an unreadable response. Try again later.", res.status);
  }
};

export const isRateLimitError = (e: unknown): e is GitHubError =>
  e instanceof GitHubError && (e.kind === "auth" || e.kind === "rate");

/** Expected GitHub refusals (rate limit / bad token) are warnings, not crashes. */
export const logGithubError = (label: string, e: unknown): void => {
  const message = e instanceof Error ? e.message : "error";
  console.warn(label, message);
  addLog("warn", `${label}: ${message}`);
};

export const RATE_LIMIT_MESSAGE =
  "GitHub rate limit reached (60 req/hr). Add a personal access token to get 5,000 req/hr.";

export const parseRepoInput = (input: string): string | null => {
  const text = input.trim();
  const url = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)/i);
  const plain = text.match(/^([\w.-]+)\/([\w.-]+)$/);
  const m = url ?? plain;
  if (!m) return null;
  return `${m[1]}/${m[2].replace(/\.git$/i, "")}`;
};

/** Extracts a lowercase "owner/repo" from repo links, release links or plain owner/repo text; falls back to the cleaned input. */
export const normalizeGitHubRepoUrl = (url: string): string => {
  const repo = parseRepoInput(url);
  if (repo) return repo.toLowerCase();
  return url.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
};

export const repoToId = (fullName: string): string => fullName.toLowerCase().replace("/", "-");

const GLYPHS: Record<Category, string> = Object.fromEntries(
  CATEGORIES.map((c) => [c, CATEGORY_META[c].icon]),
) as Record<Category, string>;

const PALETTE: [string, string][] = [
  ["#5E5CE6", "#0A84FF"],
  ["#FF6B6B", "#C2185B"],
  ["#30B0C7", "#1C7C8C"],
  ["#FF9F0A", "#E8590C"],
  ["#34C759", "#1B8A3A"],
  ["#BF5AF2", "#6E2BD1"],
];

const MD_IMG = /!\[[^\]]*\]\((https?:\/\/[^\s)]+)/g;
const HTML_IMG = /<img[^>]+src=["'](https?:\/\/[^"']+)["']/gi;
const BADGE = /shields\.io|badge\.svg|badgen\.net|img\.shields|badge\.fury|travis-ci|github\.com\/[^/]+\/[^/]+\/workflows\/.*badge/i;

/** Image URLs found in a release body, deduplicated, without badges. */
export const extractScreenshots = (body: string | null | undefined): string[] => {
  if (!body) return [];
  const found = new Set<string>();
  for (const re of [MD_IMG, HTML_IMG]) {
    re.lastIndex = 0;
    let m = re.exec(body);
    while (m) {
      if (!BADGE.test(m[1])) found.add(m[1]);
      m = re.exec(body);
    }
  }
  return [...found].slice(0, 8);
};

const buildApp = (repo: GhRepo, queryHint = "", releaseBody = "", allNotes = ""): IndexedApp => {
  const storeLinks = extractStoreLinks(releaseBody, allNotes, repo.description, repo.homepage);
  const shots = extractScreenshots(releaseBody);
  const screenshots = shots.length > 0 ? shots : [`https://opengraph.githubassets.com/1/${repo.owner.login}/${repo.name}`];
  const notes = cleanMarkdown(releaseBody).slice(0, 600);
  const category = inferCategory(repo.name, repo.topics ?? [], repo.description ?? "", queryHint);
  const hash = [...repo.full_name].reduce((a, c) => a + c.charCodeAt(0), 0);
  const desc = repo.description?.trim() || `${repo.full_name} — open-source iOS app on GitHub.`;
  return {
    id: repoToId(repo.full_name),
    name: repo.name,
    displayName: repo.name,
    tagline: desc.length > 70 ? `${desc.slice(0, 67)}…` : desc,
    repo: repo.full_name,
    category,
    stars: repo.stargazers_count,
    iconUrl: `https://github.com/${repo.owner.login}.png?size=160`,
    iconColors: PALETTE[hash % PALETTE.length],
    glyph: GLYPHS[category],
    description: desc,
    isFeatured: false,
    rank: 999,
    license: repo.license?.spdx_id && repo.license.spdx_id !== "NOASSERTION" ? repo.license.spdx_id : "Not specified",
    minIos: "",
    inCatalog: true,
    screenshots,
    whatsNew: notes || undefined,
    storeLinks: storeLinks.length > 0 ? storeLinks : undefined,
  };
};

const HEAD_TIMEOUT_MS = 6000;

/** Size of a linked file from its headers; 0 when the server does not say or cannot be reached. */
const headSize = async (url: string): Promise<number> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), HEAD_TIMEOUT_MS);
  try {
    const res = await fetch(url, { method: "HEAD", signal: ctrl.signal, redirect: "follow" });
    const n = Number(res.headers.get("content-length"));
    return res.ok && Number.isFinite(n) ? n : 0;
  } catch (e) {
    console.warn("Size lookup failed", e instanceof Error ? e.message : "error");
    return 0;
  } finally {
    clearTimeout(timer);
  }
};

const MAX_BODY_LINKS_PER_REPO = 4;

/**
 * Files per release: the release assets, plus direct links written in the release notes
 * (files hosted elsewhere or not attached as assets). Pre-releases and older releases up to the depth are included.
 */
/** `maxTags` stops the read after that many releases that carry a file; the newest one is enough for an update check. */
const toIpaReleases = async (appId: string, releases: GhRelease[], maxTags = tagsWithFilesFor(releaseDepth)): Promise<IpaRelease[]> => {
  const out: IpaRelease[] = [];
  const types = getEnabledFileTypes();
  const exts = types.map((t) => fileTypeMeta(t).ext);
  const list = Array.isArray(releases) ? releases.slice(0, 100) : [];
  let tags = 0;
  let bodyLinks = 0;
  for (const raw of list) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Partial<GhRelease>;
    if (r.draft) continue;
    const tag = typeof r.tag_name === "string" && r.tag_name.trim() ? r.tag_name.trim().slice(0, 200) : "";
    if (!tag) continue;
    const body = typeof r.body === "string" ? r.body.slice(0, 50_000) : "";
    const releaseUrl = typeof r.html_url === "string" ? r.html_url : "";
    const publishedAt = typeof r.published_at === "string" && r.published_at ? r.published_at : typeof r.created_at === "string" && r.created_at ? r.created_at : new Date(0).toISOString();
    const assets = Array.isArray(r.assets) ? r.assets.slice(0, 200).filter((a): a is GhAsset => !!a && typeof a === "object" && typeof a.name === "string" && typeof a.browser_download_url === "string" && typeof a.size === "number" && Number.isFinite(a.size)) : [];
    let found = false;
    const seenUrls = new Set<string>();
    for (const type of types) {
      const asset = assets.find((a) => fileTypeFromName(a.name) === type && a.size > 0 && /^https?:\/\//i.test(a.browser_download_url));
      if (!asset) continue;
      found = true;
      seenUrls.add(asset.browser_download_url);
      out.push({
        id: releaseId(appId, tag, type),
        appId,
        versionTag: tag,
        ipaName: asset.name.slice(0, 300),
        ipaUrl: asset.browser_download_url,
        fileType: type,
        prerelease: r.prerelease === true,
        releaseUrl,
        fileSizeBytes: Math.floor(asset.size),
        fileSizeFormatted: formatBytes(Math.floor(asset.size)),
        downloadCount: typeof asset.download_count === "number" && Number.isFinite(asset.download_count) ? asset.download_count : 0,
        publishedAt,
        body,
        sha256: typeof asset.digest === "string" ? asset.digest.replace(/^sha256:/, "") : "",
      });
    }
    if (!found && body && bodyLinks < MAX_BODY_LINKS_PER_REPO) {
      for (const link of extractFileLinks(body, exts)) {
        if (seenUrls.has(link.url) || bodyLinks >= MAX_BODY_LINKS_PER_REPO) continue;
        const type = fileTypeFromName(link.name);
        if (!type) continue;
        // A release page link to an attached asset with a zero or unknown size is resolved by its headers.
        const size = await headSize(link.url);
        bodyLinks += 1;
        if (size <= 0) continue;
        found = true;
        seenUrls.add(link.url);
        out.push({
          id: releaseId(appId, tag, type),
          appId,
          versionTag: tag,
          ipaName: link.name.slice(0, 300),
          ipaUrl: link.url,
          fileType: type,
          prerelease: r.prerelease === true,
          releaseUrl,
          fileSizeBytes: size,
          fileSizeFormatted: formatBytes(size),
          downloadCount: 0,
          publishedAt,
          body,
          sha256: "",
        });
        break;
      }
    }
    if (found) tags += 1;
    if (tags >= maxTags) break;
  }
  return out;
};

export const scanRepository = async (
  fullName: string,
  token?: string,
  repoHint?: GhRepo,
  queryHint = "",
): Promise<ScanItem> => {
  const repo = repoHint ?? (await ghFetch<GhRepo>(`/repos/${fullName}`, token));
  const rawReleases = await ghFetchCached<GhRelease[]>(`/repos/${repo.full_name}/releases?per_page=${releaseDepth}`, token);
  const releases = Array.isArray(rawReleases) ? rawReleases.filter((r): r is GhRelease => !!r && typeof r === "object") : [];
  const bodyHit = (r: GhRelease) => typeof r.body === "string" && extractFileLinks(r.body, getEnabledFileTypes().map((t) => fileTypeMeta(t).ext)).length > 0;
  const ipaReleases = releases.filter((r) => !r.draft && ((Array.isArray(r.assets) && r.assets.some((a) => !!a && typeof a === "object" && fileTypeFromName(a.name) !== null && a.size > 0)) || bodyHit(r)));
  const app = buildApp(repo, queryHint, ipaReleases[0]?.body ?? releases[0]?.body ?? "", releases.slice(0, 10).map((r) => (typeof r.body === "string" ? r.body : "")).join("\n"));
  const icon = await findRepoIcon(repo.full_name);
  if (icon) app.iconUrl = icon;
  return { app, releases: await toIpaReleases(app.id, releases) };
};

/** Repositories per page when a topic is scanned (GitHub allows up to 100). */
export const TOPIC_PAGE_SIZE = 30;

export const searchTopic = async (topic: string, token?: string, page = 1): Promise<GhRepo[]> => {
  const q = encodeURIComponent(`topic:${topic}`);
  const res = await ghFetchCached<{ items?: GhRepo[] }>(
    `/search/repositories?q=${q}&sort=stars&order=desc&per_page=${TOPIC_PAGE_SIZE}&page=${page}`,
    token,
  );
  return res && Array.isArray(res.items) ? res.items.filter((r): r is GhRepo => !!r && typeof r === "object" && typeof r.full_name === "string") : [];
};

export const SEARCH_PAGE_SIZE = 15;
/** GitHub exposes at most 1,000 search results: 67 pages of 15. */
export { MAX_SEARCH_PAGES } from "@/lib/search-limits";
import { MAX_SEARCH_PAGES } from "@/lib/search-limits";

export interface RepoPage {
  items: GhRepo[];
  hasMore: boolean;
}

/** One page of repository search for a free-text term, topic or iOS-app keyword. */
export const searchRepositories = async (
  term: string,
  token?: string,
  page = 1,
  mode: "text" | "topic" = "text",
  minStars = 0,
): Promise<RepoPage> => {
  const clean = term.trim().replace(/[^\w\s.+#-]/g, " ").trim();
  const base = mode === "topic" ? `topic:${clean.replace(/\s+/g, "-")}` : `${clean} in:name,description,topics,readme`;
  const query = minStars > 0 ? `${base} stars:>=${Math.floor(minStars)}` : base;
  const res = await ghFetchCached<{ items?: GhRepo[]; total_count?: number }>(
    `/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${SEARCH_PAGE_SIZE}&page=${page}`,
    token,
  );
  const items = res && Array.isArray(res.items) ? res.items.filter((r): r is GhRepo => !!r && typeof r === "object" && typeof r.full_name === "string") : [];
  const total = typeof res?.total_count === "number" && Number.isFinite(res.total_count) ? res.total_count : items.length;
  return { items, hasMore: items.length > 0 && page < Math.min(MAX_SEARCH_PAGES, Math.ceil(total / SEARCH_PAGE_SIZE)) };
};

export type { GhRepo };

/** Reads the quota for a token (or anonymous) and publishes it to useGithubStatus. */
export const checkRateLimit = async (token?: string): Promise<void> => {
  await ghFetch<unknown>("/rate_limit", token);
};

/** Releases asked from GitHub by an update check: only the newest few, so the check stays small and fast. */
export const UPDATE_RELEASES_PER_PAGE = 10;

export interface FetchReleasesOptions {
  /** Stop after this many releases that carry a file. */
  maxTags?: number;
  /** Releases asked from GitHub in one request. */
  releasesPerPage?: number;
}

/** Lightweight update check: reads the repo's latest releases only. */
export const fetchIpaReleases = async (
  fullName: string,
  appId: string,
  token?: string,
  options?: FetchReleasesOptions,
): Promise<IpaRelease[]> => {
  const viaPage = async (): Promise<IpaRelease[]> =>
    (await scanRepositoryHtml(fullName, "", { maxTags: 3, withIcon: false })).releases.map((r) => ({ ...r, appId }));
  // With only a browser sign-in (no token), read the releases page as the signed-in user: no API quota.
  if (!(token?.trim() || tokenProvider().trim()) && hasGithubSession()) return viaPage();
  try {
    return await fetchIpaReleasesApi(fullName, appId, token, options);
  } catch (e) {
    if (!isRateLimitError(e) || !hasGithubSession()) throw e;
    logGithubError("API refused, using signed-in releases page", e);
    return viaPage();
  }
};

const fetchIpaReleasesApi = async (
  fullName: string,
  appId: string,
  token?: string,
  options?: FetchReleasesOptions,
): Promise<IpaRelease[]> => {
  if (typeof fullName !== "string" || !/^[^/\s]+\/[^/\s]+$/.test(fullName.trim())) throw new Error("This app has no valid GitHub repository.");
  const perPage = Math.min(100, Math.max(1, Math.floor(options?.releasesPerPage ?? releaseDepth) || 10));
  const releases = await ghFetchCached<unknown>(`/repos/${fullName}/releases?per_page=${perPage}`, token);
  if (!Array.isArray(releases)) throw new Error("GitHub returned an unexpected release list.");
  return await toIpaReleases(appId, releases as GhRelease[], options?.maxTags);
};

const versionParts = (tag: unknown): number[] => (String(tag ?? "").match(/\d+/g) ?? []).map(Number);

/** True when a release is newer than the stored one: higher version, or same version published later. */
export const isNewerRelease = (
  latest: { versionTag: string; publishedAt: string },
  current: { version: string; publishedAt?: string },
): boolean => {
  const latestTag = typeof latest?.versionTag === "string" ? latest.versionTag : String(latest?.versionTag ?? "");
  const currentTag = typeof current?.version === "string" ? current.version : String(current?.version ?? "");
  if (latestTag === currentTag) return false;
  const a = versionParts(latestTag);
  const b = versionParts(currentTag);
  if (a.length > 0 && b.length > 0) {
    for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
      const diff = (a[i] ?? 0) - (b[i] ?? 0);
      if (diff !== 0) return diff > 0;
    }
  }
  if (!current?.publishedAt) return true;
  const latestTime = Date.parse(typeof latest?.publishedAt === "string" ? latest.publishedAt : "");
  const currentTime = Date.parse(typeof current.publishedAt === "string" ? current.publishedAt : "");
  if (!Number.isFinite(latestTime)) return false;
  if (!Number.isFinite(currentTime)) return true;
  return latestTime > currentTime;
};

/**
 * Scans a repo for .ipa releases. Without a token it reads the public releases page (no API quota);
 * with a token it uses the API and falls back to the page if GitHub refuses.
 */
export const scanRepositoryAuto = async (fullName: string, token?: string, queryHint = ""): Promise<ScanItem> => {
  const key = token?.trim() || tokenProvider().trim();
  if (!key) return scanRepositoryHtml(fullName, queryHint);
  try {
    return await scanRepository(fullName, key, undefined, queryHint);
  } catch (e) {
    if (!isRateLimitError(e)) throw e;
    logGithubError("API refused, using releases page", e);
    return scanRepositoryHtml(fullName, queryHint);
  }
};
