import { parseRepoInput } from "@/lib/github";
import { parseSourceJson } from "@/lib/source-parse";
import type { Source } from "@/store/types";

const RAW = "https://raw.githubusercontent.com";
const API = "https://api.github.com";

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
    res = await fetch(`${API}${path}`, { headers });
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
  return (await res.json()) as T;
}

/** Fetches text from a URL and reports a clear error for HTTP failures or a dead network. */
async function fetchSourceText(url: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json, text/plain, */*" } });
  } catch (error) {
    console.warn("Source fetch failed", error instanceof Error ? error.message : "network error");
    throw new Error("Could not reach the source URL. Check your connection and the link.");
  }
  if (!res.ok) {
    if (res.status === 404) throw new Error(`repo.json was not found at ${url}.`);
    throw new Error(`Could not load repo.json (HTTP ${res.status}).`);
  }
  return res.text();
}

/** Like fetchSourceText, but a 404 returns null so other candidate paths can be tried. */
async function tryFetchRaw(url: string): Promise<string | null> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch (error) {
    console.warn("Source probe failed", error instanceof Error ? error.message : "network error");
    throw new Error("Could not reach GitHub. Check your connection.");
  }
  if (!res.ok) return null;
  return res.text();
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
  const repoInfo = await githubApi<RepoInfo>(
    `/repos/${encodeURIComponent(ownerInput)}/${encodeURIComponent(repoInput)}`,
    token,
  );
  const owner = repoInfo.owner?.login || ownerInput;
  const repo = repoInfo.name || repoInput;
  const canonical = `${owner}/${repo}`;
  const branches = Array.from(new Set([repoInfo.default_branch || "main", "main", "master"]));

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
      const files = (tree.tree ?? [])
        .filter((e) => e.type === "blob" && typeof e.path === "string" && /(^|\/)repo\.json$/i.test(e.path))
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
  try {
    const parsed = parseSourceJson(await fetchSourceText(source.jsonURL));
    return {
      ...source,
      name: parsed.name || source.name,
      apps: parsed.apps,
      lastRefreshedAt: nowIso(),
    };
  } catch (error) {
    // A GitHub source may have moved its repo.json; resolve it again by repository.
    if (source.repo && source.input && !isDirectSourceUrl(source.input)) {
      return resolveGitHubSource(source.repo, token);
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
        return { items: res.items ?? [], error: null as Error | null };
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
    if (!repo?.full_name || byName.has(repo.full_name)) continue;
    byName.set(repo.full_name, {
      fullName: repo.full_name,
      name: repo.name,
      owner: repo.owner?.login ?? repo.full_name.split("/")[0],
      description: repo.description?.trim() || "",
      stars: repo.stargazers_count ?? 0,
      url: repo.html_url || `https://github.com/${repo.full_name}`,
    });
  }
  return [...byName.values()].sort((a, b) => b.stars - a.stars).slice(0, 30);
};
