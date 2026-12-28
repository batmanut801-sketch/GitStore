import { parseRepoInput } from "@/lib/github";
import { parseSourceJson, sanitizeSourceApps, sanitizeSavedSources } from "@/lib/source-parse";
import type { Source } from "@/store/types";

const RAW = "https://raw.githubusercontent.com";
const API = "https://api.github.com";
const SOURCE_TIMEOUT_MS = 20_000;
/** A repo.json larger than this is refused so a huge source cannot run the app out of memory. */
export const MAX_SOURCE_BYTES = 4 * 1024 * 1024;

const fetchWithTimeout = async (url: string, init?: RequestInit): Promise<Response> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SOURCE_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
};

const readTextLimited = async (res: Response): Promise<string> => {
  const length = Number(res.headers?.get?.("content-length"));
  if (Number.isFinite(length) && length > MAX_SOURCE_BYTES) throw new Error("This repo.json file is too large.");
  const body = await res.text();
  if (typeof body !== "string") throw new Error("The source returned an empty response.");
  if (body.length > MAX_SOURCE_BYTES) throw new Error("This repo.json file is too large.");
  return body;
};

export { sanitizeSavedSources };

/** Places checked for a repo.json when a GitHub repository is added by hand. */
export const SOURCE_PATHS = ["repo.json", "docs/repo.json", "altstore/repo.json", ".github/repo.json"] as const;

const hashKey = (value: string): string => {
  let h = 5381;
  for (let i = 0; i < value.length; i += 1) h = ((h << 5) + h + value.charCodeAt(i)) >>> 0;
  return h.toString(36);
};

export const sourceIdFor = (key: string): string => `source-${hashKey(key.trim().toLowerCase())}`;

const rawUrl = (owner: string, repo: string, branch: string, path: string): string => {
  const safePath = path.split("/").map(encodeURIComponent).join("/");
  return `${RAW}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeURIComponent(branch)}/${safePath}`;
};

/** Reads api.github.com with the saved token when there is one, or without a token when there is none. */
async function githubApi<T>(path: string, token?: string): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
  const key = token?.trim();
  if (key) headers.Authorization = `Bearer ${key}`;
  let res: Response;
  try {
    res = await fetchWithTimeout(`${API}${path}`, { headers });
  } catch (error) {
    console.warn("GitHub request failed", error instanceof Error ? error.message : "network error");
    throw new Error("Could not reach GitHub. Check your connection.");
  }
  if (!res.ok) {
    if (res.status === 401) throw new Error("GitHub rejected your access token. Update or clear it in GitHub settings.");
    if (res.status === 403 || res.status === 429) {
      throw new Error(
        key
          ? "GitHub rate limit or permission error. Wait a bit, or check your token."
          : "GitHub rate limit reached. Wait a minute, or add a personal access token in GitHub settings.",
      );
    }
    if (res.status === 404) throw new Error("Repository not found on GitHub.");
    throw new Error(`GitHub returned an error (${res.status}).`);
  }
  try {
    const data: unknown = await res.json();
    if (data === null || (typeof data !== "object" && typeof data !== "string")) throw new Error("empty response");
    return data as T;
  } catch {
    throw new Error("GitHub returned an unreadable response. Try again later.");
  }
}

/** Fetches text from a URL and reports a clear error for HTTP failures or a dead network. */
async function fetchSourceText(url: string): Promise<string> {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url.trim())) throw new Error("This source has no valid repo.json link.");
  let res: Response;
  try {
    res = await fetchWithTimeout(url, { headers: { Accept: "application/json, text/plain, */*" } });
  } catch (error) {
    const timedOut = error instanceof Error && /abort/i.test(error.name || error.message);
    console.warn("Source fetch failed", error instanceof Error ? error.message : "network error");
    throw new Error(timedOut ? "The source did not answer in time." : "Could not reach the source URL. Check your connection and the link.");
  }
  if (!res || !res.ok) {
    const status = res?.status ?? 0;
    if (status === 404) throw new Error(`repo.json was not found at ${url}.`);
    throw new Error(`Could not load repo.json (HTTP ${status}).`);
  }
  try {
    return await readTextLimited(res);
  } catch (error) {
    if (error instanceof Error && error.message === "This repo.json file is too large.") throw error;
    throw new Error("Could not read repo.json from the source.");
  }
}

/** Like fetchSourceText, but a 404 returns null so other candidate paths can be tried. */
async function tryFetchRaw(url: string): Promise<string | null> {
  let res: Response;
  try {
    res = await fetchWithTimeout(url);
  } catch (error) {
    console.warn("Source probe failed", error instanceof Error ? error.message : "network error");
    throw new Error("Could not reach GitHub. Check your connection.");
  }
  if (!res || !res.ok) return null;
  try {
    return await readTextLimited(res);
  } catch {
    return null;
  }
}

/** True for a direct repo.json link (raw.githubusercontent.com or any https URL ending in .json). */
export const isDirectSourceUrl = (input: string): boolean => {
  if (!/^https?:\/\//i.test(input)) return false;
  try {
    const url = new URL(input);
    if (/^(www\.)?github\.com$/i.test(url.hostname)) return false;
    return url.hostname.toLowerCase() === "raw.githubusercontent.com" || /\.json$/i.test(url.pathname);
  } catch {
    return false;
  }
};

const infoFromDirectUrl = (url: string): { name: string; owner: string; repo: string } => {
  try {
    const parsed = new URL(url);
    if (parsed.hostname.toLowerCase() === "raw.githubusercontent.com") {
      const parts = parsed.pathname.split("/").filter(Boolean).map(decodeURIComponent);
      const owner = parts[0] || parsed.hostname;
      const repo = parts[1] || "";
      return { name: repo || owner, owner, repo: repo ? `${owner}/${repo}` : "" };
    }
    return { name: parsed.hostname, owner: parsed.hostname, repo: "" };
  } catch {
    return { name: "Source", owner: "", repo: "" };
  }
};

const nowIso = (): string => new Date().toISOString();

/** Resolves a direct repo.json URL into a cached source. */
export const resolveDirectSource = async (url: string): Promise<Source> => {
  const parsed = parseSourceJson(await fetchSourceText(url));
  const info = infoFromDirectUrl(url);
  const now = nowIso();
  return {
    id: sourceIdFor(info.repo || url),
    name: parsed.name || info.name,
    owner: info.owner,
    repo: info.repo,
    input: url,
    jsonURL: url,
    apps: parsed.apps,
    addedAt: now,
    lastRefreshedAt: now,
  };
};

interface RepoInfo {
  full_name?: string;
  name?: string;
  owner?: { login?: string };
  default_branch?: string;
}

interface TreeInfo {
  tree?: { path?: string; type?: string }[];
}

/** Finds and reads repo.json in a GitHub repository (default branch, common paths, then the tree). */
export const resolveGitHubSource = async (fullName: string, token?: string): Promise<Source> => {
  const slash = fullName.indexOf("/");
  const ownerInput = fullName.slice(0, slash);
  const repoInput = fullName.slice(slash + 1);
  const repoInfoRaw = await githubApi<RepoInfo>(
    `/repos/${encodeURIComponent(ownerInput)}/${encodeURIComponent(repoInput)}`,
    token,
  );
  const repoInfo: RepoInfo = repoInfoRaw && typeof repoInfoRaw === "object" ? repoInfoRaw : {};
  const owner = typeof repoInfo.owner?.login === "string" && repoInfo.owner.login.trim() ? repoInfo.owner.login.trim() : ownerInput;
  const repo = typeof repoInfo.name === "string" && repoInfo.name.trim() ? repoInfo.name.trim() : repoInput;
  if (!owner || !repo) throw new Error("Enter a GitHub repository like owner/repo.");
  const canonical = `${owner}/${repo}`;
  const branches = Array.from(new Set([typeof repoInfo.default_branch === "string" && repoInfo.default_branch.trim() ? repoInfo.default_branch.trim() : "main", "main", "master"]));

  let jsonURL = "";
  let text: string | null = null;

  outer: for (const branch of branches) {
    for (const path of SOURCE_PATHS) {
      const url = rawUrl(owner, repo, branch, path);
      const body = await tryFetchRaw(url);
      if (body !== null) {
        jsonURL = url;
        text = body;
        break outer;
      }
    }
  }

  if (text === null) {
    // Also look anywhere in the repository tree for a file named repo.json.
    let treeHit: string | null = null;
    try {
      const tree = await githubApi<TreeInfo>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/git/trees/${encodeURIComponent(branches[0])}?recursive=1`,
        token,
      );
      const entries = tree && typeof tree === "object" && Array.isArray(tree.tree) ? tree.tree.slice(0, 100_000) : [];
      const files = entries
        .filter((e) => e && typeof e === "object" && e.type === "blob" && typeof e.path === "string" && /(^|\/)repo\.json$/i.test(e.path))
        .map((e) => e.path as string)
        .sort((a, b) => a.split("/").length - b.split("/").length || a.length - b.length);
      treeHit = files[0] ?? null;
    } catch (error) {
      console.warn("Source tree lookup failed", error instanceof Error ? error.message : "error");
    }
    if (treeHit) {
      const url = rawUrl(owner, repo, branches[0], treeHit);
      const body = await tryFetchRaw(url);
      if (body !== null) {
        jsonURL = url;
        text = body;
      }
    }
  }

  if (text === null) {
    let hasReleases = false;
    try {
      const releases = await githubApi<unknown[]>(
        `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases?per_page=1`,
        token,
      );
      hasReleases = Array.isArray(releases) && releases.length > 0;
    } catch (error) {
      console.warn("Source releases lookup failed", error instanceof Error ? error.message : "error");
    }
    if (hasReleases) {
      throw new Error(`${canonical} has GitHub releases, but no repo.json source file. Add a repo.json before adding it as a source.`);
    }
    throw new Error(`No repo.json found in ${canonical}. Checked repo.json, docs/repo.json, altstore/repo.json, .github/repo.json and the repository tree.`);
  }

  const parsed = parseSourceJson(text);
  const now = nowIso();
  return {
    id: sourceIdFor(canonical),
    name: parsed.name || repo,
    owner,
    repo: canonical,
    input: fullName,
    jsonURL,
    apps: parsed.apps,
    addedAt: now,
    lastRefreshedAt: now,
  };
};

/** Accepts a direct repo.json URL, owner/repo or a github.com repository URL. */
export const resolveSourceInput = async (raw: string, token?: string): Promise<Source> => {
  const input = raw.trim();
  if (!input) throw new Error("Enter a repo.json URL or a GitHub repository (owner/repo).");
  const repo = parseRepoInput(input);
  if (repo) return resolveGitHubSource(repo, token);
  if (isDirectSourceUrl(input)) return resolveDirectSource(input);
  if (/^https?:\/\//i.test(input)) throw new Error("Enter a link to a repo.json file, or a GitHub repository (owner/repo or github.com URL).");
  throw new Error("Enter a repo.json URL or a GitHub repository like owner/repo.");
};

/** Re-reads a saved source's repo.json and returns the updated copy. */
export const refreshSourceData = async (source: Source, token?: string): Promise<Source> => {
  const clean: Source = sanitizeSavedSources([source])[0] ?? {
    id: typeof source?.id === "string" && source.id ? source.id : "source-unknown",
    name: typeof source?.name === "string" && source.name ? source.name : "Source",
    owner: typeof source?.owner === "string" ? source.owner : "",
    repo: typeof source?.repo === "string" ? source.repo : "",
    input: typeof source?.input === "string" ? source.input : "",
    jsonURL: typeof source?.jsonURL === "string" ? source.jsonURL : "",
    apps: sanitizeSourceApps(source?.apps),
    addedAt: nowIso(),
    lastRefreshedAt: nowIso(),
  };
  try {
    if (!clean.jsonURL || !/^https?:\/\//i.test(clean.jsonURL)) throw new Error("This source has no valid repo.json link.");
    const parsed = parseSourceJson(await fetchSourceText(clean.jsonURL));
    return {
      ...clean,
      name: parsed.name || clean.name,
      apps: parsed.apps,
      lastRefreshedAt: nowIso(),
    };
  } catch (error) {
    // A GitHub source may have moved its repo.json; resolve it again by repository.
    if (clean.repo && clean.input && !isDirectSourceUrl(clean.input)) {
      try {
        return await resolveGitHubSource(clean.repo, token);
      } catch (fallbackError) {
        if (error instanceof Error && /too large|did not answer in time/i.test(error.message)) throw error;
        throw fallbackError;
      }
    }
    throw error;
  }
};

export interface SourceSearchResult {
  fullName: string;
  name: string;
  owner: string;
  description: string;
  stars: number;
  url: string;
}

interface SearchRepo {
  full_name: string;
  name: string;
  owner?: { login?: string };
  description?: string | null;
  stargazers_count?: number;
  html_url?: string;
}

/** Finds GitHub repositories that look like AltStore/SideStore sources, using api.github.com only. */
export const searchSourceRepositories = async (term: string, token?: string): Promise<SourceSearchResult[]> => {
  const clean = term.trim().replace(/[^\w\s.+#-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  const queries = clean
    ? [`${clean} altstore in:name,description,topics`, `${clean} "repo.json" in:readme,description`]
    : ["topic:altstore", "topic:sidestore"];
  const settled = await Promise.all(
    queries.map(async (q) => {
      try {
        const res = await githubApi<{ items?: SearchRepo[] }>(
          `/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=15`,
          token,
        );
        const items = res && typeof res === "object" && Array.isArray(res.items) ? res.items.slice(0, 30).filter((r): r is SearchRepo => !!r && typeof r === "object" && typeof r.full_name === "string") : [];
        return { items, error: null as Error | null };
      } catch (error) {
        console.warn("Source search failed", error instanceof Error ? error.message : "error");
        return { items: [] as SearchRepo[], error: error instanceof Error ? error : new Error("GitHub search failed.") };
      }
    }),
  );
  const pages = settled.map((s) => s.items);
  if (pages.every((items) => items.length === 0)) {
    const failed = settled.find((s) => s.error);
    if (failed?.error) throw failed.error;
  }
  const byName = new Map<string, SourceSearchResult>();
  for (const repo of pages.flat()) {
    if (!repo?.full_name || typeof repo.full_name !== "string" || byName.has(repo.full_name)) continue;
    const fullName = repo.full_name;
    const stars = typeof repo.stargazers_count === "number" && Number.isFinite(repo.stargazers_count) ? repo.stargazers_count : 0;
    byName.set(fullName, {
      fullName,
      name: typeof repo.name === "string" && repo.name ? repo.name : fullName.split("/")[1] || fullName,
      owner: typeof repo.owner?.login === "string" && repo.owner.login ? repo.owner.login : fullName.split("/")[0],
      description: typeof repo.description === "string" ? repo.description.trim() : "",
      stars,
      url: typeof repo.html_url === "string" && repo.html_url ? repo.html_url : `https://github.com/${fullName}`,
    });
  }
  return [...byName.values()].sort((a, b) => b.stars - a.stars).slice(0, 30);
};
