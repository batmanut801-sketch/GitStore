import { extractStoreLinks } from "@/lib/store-links";
import { findRepoIcon } from "@/lib/repo-icon";
import { getSessionCookieHeader } from "@/lib/session";
import { formatBytes } from "@/lib/format";
import { fileTypeMeta, getEnabledFileTypes, releaseId } from "@/lib/file-types";
import type { FileType } from "@/store/types";
import { inferCategory, CATEGORIES, CATEGORY_META } from "@/lib/categories";
import { MAX_SEARCH_PAGES } from "@/lib/search-limits";
import { CORS_MESSAGE, GitHubError, NETWORK_MESSAGE } from "@/lib/github-errors";
import type { IndexedApp, IpaRelease, ScanItem } from "@/store/types";

/**
 * Token-free GitHub access: reads github.com web pages instead of the REST API,
 * so it never consumes API quota.
 */
const WEB = "https://github.com";
const HEADERS = { Accept: "text/html,application/xhtml+xml", "X-Requested-With": "XMLHttpRequest" };

/** A page that gets no answer in this time fails instead of holding a scan up. */
const HTML_TIMEOUT_MS = 20000;

const getHtml = async (url: string): Promise<string> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), HTML_TIMEOUT_MS);
  let res: Response;
  try {
    const cookie = getSessionCookieHeader();
    res = await fetch(url, { headers: cookie ? { ...HEADERS, Cookie: cookie } : HEADERS, credentials: "include", signal: ctrl.signal });
  } catch {
    throw new GitHubError(ctrl.signal.aborted ? "GitHub did not answer in time." : NETWORK_MESSAGE, 0, "network");
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 429) throw new GitHubError("GitHub is slowing page requests. Try again in a moment.", 429, "rate");
  if (res.status === 404) throw new GitHubError("Page not found on GitHub.", 404);
  if (!res.ok) throw new GitHubError(`GitHub returned an error (${res.status}).`, res.status);
  return res.text();
};

const NOT_REPOS = new Set([
  "search", "topics", "orgs", "settings", "login", "signup", "features", "marketplace", "explore", "sponsors",
  "about", "pricing", "notifications", "collections", "trending", "enterprise", "security", "pulls", "issues",
  "codespaces", "apps", "new", "join", "users", "site", "contact", "readme", "customer-stories",
]);

/** Repositories listed on one GitHub search results page. */
export interface SearchPageResult {
  repos: string[];
  hasMore: boolean;
  error?: "cors_blocked" | "failed" | "rate_limited";
  message?: string;
}

export const fetchSearchPageRepos = async (term: string, page: number): Promise<SearchPageResult> => {
  let html: string;
  try {
    html = await getHtml(`${WEB}/search?q=${encodeURIComponent(term)}&type=repositories&p=${page}`);
  } catch (e) {
    if (e instanceof GitHubError && (e.kind === "rate" || e.status === 403 || e.status === 429)) {
      return { repos: [], hasMore: false, error: "rate_limited", message: e.message };
    }
    if (e instanceof GitHubError && e.kind === "network") {
      return { repos: [], hasMore: false, error: "cors_blocked", message: CORS_MESSAGE };
    }
    return { repos: [], hasMore: false, error: "failed", message: e instanceof Error ? e.message : NETWORK_MESSAGE };
  }
  const found = new Set<string>();
  for (const m of html.matchAll(/"hl_name":"([\w.-]+\/[\w.-]+)"/g)) found.add(m[1]);
  if (found.size === 0) {
    for (const m of html.matchAll(/href="\/([\w.-]+)\/([\w.-]+)"/g)) {
      if (!NOT_REPOS.has(m[1].toLowerCase())) found.add(`${m[1]}/${m[2]}`);
    }
  }
  return { repos: [...found], hasMore: found.size > 0 && page < MAX_SEARCH_PAGES };
};

const PALETTE: [string, string][] = [
  ["#5E5CE6", "#0A84FF"],
  ["#FF6B6B", "#C2185B"],
  ["#30B0C7", "#1C7C8C"],
  ["#FF9F0A", "#E8590C"],
  ["#34C759", "#1B8A3A"],
  ["#BF5AF2", "#6E2BD1"],
];

const toBytes = (text: string): number => {
  const m = text.match(/([\d.]+)\s*(KB|MB|GB|Bytes)/i);
  if (!m) return 0;
  const n = Number(m[1]);
  const unit = m[2].toUpperCase();
  return Math.round(n * (unit === "GB" ? 1024 ** 3 : unit === "MB" ? 1024 ** 2 : unit === "KB" ? 1024 : 1));
};

const decode = (s: string): string => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

export interface HtmlScanOptions {
  /** Release asset pages to read after the releases page (newest first). Defaults to 3. */
  maxTags?: number;
  /** Also look up the repository's icon (extra requests). Defaults to true. */
  withIcon?: boolean;
}

/** Scans a repo's public releases page for .ipa downloads. */
export const scanRepositoryHtml = async (fullName: string, queryHint = "", options: HtmlScanOptions = {}): Promise<ScanItem> => {
  const [owner, name] = fullName.split("/");
  const page = await getHtml(`${WEB}/${fullName}/releases`);
  const tags: string[] = [];
  for (const m of page.matchAll(/releases\/expanded_assets\/([^"?#]+)"/g)) {
    const tag = decodeURIComponent(m[1]);
    if (!tags.includes(tag)) tags.push(tag);
  }
  const appId = fullName.toLowerCase().replace("/", "-");
  const releases: IpaRelease[] = [];
  const parseAssets = (html: string, tag: string) => {
    for (const type of getEnabledFileTypes()) parseAssetsOfType(html, tag, type);
  };
  const parseAssetsOfType = (html: string, tag: string, type: FileType) => {
    const re = new RegExp(`href="(/${owner}/${name}/releases/download/[^"]+?\\${fileTypeMeta(type).ext})"([\\s\\S]{0,600})`, "i");
    const m = html.match(re);
    if (!m) return;
    const url = `${WEB}${decode(m[1])}`;
    const fileName = decodeURIComponent(url.split("/").pop() ?? `app${fileTypeMeta(type).ext}`);
    const bytes = toBytes(m[2].replace(/<[^>]+>/g, " "));
    if (bytes <= 0) return;
    const date = html.match(/datetime="([^"]+)"/)?.[1] ?? page.match(/datetime="([^"]+)"/)?.[1] ?? new Date().toISOString();
    releases.push({
      id: releaseId(appId, tag, type),
      appId,
      versionTag: tag,
      ipaName: fileName,
      ipaUrl: url,
      fileType: type,
      releaseUrl: `${WEB}/${fullName}/releases/tag/${encodeURIComponent(tag)}`,
      fileSizeBytes: bytes,
      fileSizeFormatted: bytes ? formatBytes(bytes) : "Unknown size",
      downloadCount: 0,
      publishedAt: date,
      body: "",
      sha256: "",
    });
  };
  if (tags.length === 0) parseAssets(page, "latest");
  for (const tag of tags.slice(0, options.maxTags ?? 3)) {
    try {
      parseAssets(await getHtml(`${WEB}/${fullName}/releases/expanded_assets/${encodeURIComponent(tag)}`), tag);
    } catch (e) {
      console.warn("Release assets page failed", e instanceof Error ? e.message : "error");
    }
  }
  const stars = Number((page.match(/id="repo-stars-counter-star"[^>]*title="([\d,]+)"/)?.[1] ?? "0").replace(/,/g, ""));
  const desc = decode(page.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "").trim() || `${fullName} — open-source iOS app on GitHub.`;
  const category = inferCategory(name, [], desc, queryHint);
  const hash = [...fullName].reduce((a, c) => a + c.charCodeAt(0), 0);
  const glyphs = Object.fromEntries(CATEGORIES.map((c) => [c, CATEGORY_META[c].icon]));
  const app: IndexedApp = {
    id: appId,
    name,
    displayName: name,
    tagline: desc.length > 70 ? `${desc.slice(0, 67)}…` : desc,
    repo: fullName,
    category,
    stars,
    iconUrl: `${WEB}/${owner}.png?size=160`,
    iconColors: PALETTE[hash % PALETTE.length],
    glyph: glyphs[category],
    description: desc,
    isFeatured: false,
    rank: 999,
    license: "Not specified",
    minIos: "",
    inCatalog: true,
  };
  const links = extractStoreLinks(page, desc);
  if (links.length > 0) app.storeLinks = links;
  if (options.withIcon !== false) {
    const icon = await findRepoIcon(fullName);
    if (icon) app.iconUrl = icon;
  }
  return { app, releases };
};
