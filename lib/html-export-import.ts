import { File } from "expo-file-system";
import { getAppFolder } from "@/lib/app-folder";
import * as Sharing from "expo-sharing";
import { inferCategory } from "@/lib/categories";
import { repoToId, scanRepositoryAuto } from "@/lib/github";
import { filterValidItems } from "@/lib/ipa-validation";
import type { IndexedApp, IpaRelease, ScanItem } from "@/store/types";
import { activeToken, useAppStore } from "@/store/useAppStore";

export const EXPORT_FILENAME = "github-ipa-catalog.html";
const DATA_ID = "ipa-catalog-data";

export interface ExportResult {
  success: boolean;
  count: number;
  filename: string;
  error?: string;
}

export interface ScanStats {
  totalReposFound: number;
  ipaLinksFound: number;
  newCardsAdded: number;
  apps: IndexedApp[];
  restoredFromCatalog: number;
  /** Repos left out: no .ipa release, unknown file size, or the check failed. */
  skippedCount: number;
}

interface CatalogPayload {
  format: "github-ipa-finder-catalog";
  version: 1;
  exportedAt: string;
  apps: IndexedApp[];
  releases: IpaRelease[];
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const latestOf = (releases: IpaRelease[]): IpaRelease | undefined =>
  [...releases].sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())[0];

const fmt = (n: number): string => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

const cardHtml = (app: IndexedApp, rel: IpaRelease | undefined): string => {
  const [c1, c2] = app.iconColors;
  const ipa = rel && !rel.synthetic ? rel.ipaUrl : "";
  return `<article class="card" data-app-id="${esc(app.id)}" data-repo="${esc(app.repo)}" data-ipa-url="${esc(ipa)}">
  <div class="top"><div class="icon" style="background:linear-gradient(135deg,${esc(c1)},${esc(c2)})">${esc(app.displayName.charAt(0).toUpperCase())}</div>
  <div class="meta"><h2>${esc(app.displayName)}</h2><a class="repo" href="https://github.com/${esc(app.repo)}">${esc(app.repo)}</a><span class="pill">${esc(app.category)}</span></div></div>
  <p class="tag">${esc(app.tagline)}</p>
  <div class="facts"><span>${esc(rel?.versionTag ?? "No release")}</span><span>${esc(rel?.fileSizeFormatted ?? "-")}</span><span>&#9733; ${fmt(app.stars)}</span></div>
  <div class="btns">${ipa ? `<a class="btn primary" href="${esc(ipa)}">Download .ipa</a>` : ""}<a class="btn" href="https://github.com/${esc(app.repo)}">Open GitHub</a></div>
</article>`;
};

export const buildCatalogHtml = (apps: IndexedApp[], releases: IpaRelease[]): string => {
  const exportedAt = new Date();
  const byApp = new Map<string, IpaRelease[]>();
  for (const r of releases) byApp.set(r.appId, [...(byApp.get(r.appId) ?? []), r]);
  const counts = new Map<string, number>();
  for (const a of apps) counts.set(a.category, (counts.get(a.category) ?? 0) + 1);
  const breakdown = [...counts.entries()].map(([c, n]) => `<span class="pill">${esc(c)} · ${n}</span>`).join("");
  const payload: CatalogPayload = {
    format: "github-ipa-finder-catalog",
    version: 1,
    exportedAt: exportedAt.toISOString(),
    apps,
    releases: apps.flatMap((a) => byApp.get(a.id) ?? []),
  };
  const json = JSON.stringify(payload).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const cards = apps.map((a) => cardHtml(a, latestOf(byApp.get(a.id) ?? []))).join("\n");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GitStore - Exported Catalog</title>
<style>
:root{color-scheme:light dark;--bg:#f2f2f7;--card:#fff;--text:#000;--sub:#8e8e93;--accent:#007aff;--line:#e5e5ea}
@media(prefers-color-scheme:dark){:root{--bg:#000;--card:#1c1c1e;--text:#fff;--line:#38383a;--accent:#0a84ff}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:16px/1.4 -apple-system,BlinkMacSystemFont,"SF Pro Text",Segoe UI,Roboto,sans-serif}
header{padding:32px 20px 8px;max-width:1100px;margin:0 auto}h1{margin:0 0 4px;font-size:30px}.sub{color:var(--sub);margin:0 0 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px;padding:12px 20px 40px;max-width:1100px;margin:0 auto}
.card{background:var(--card);border-radius:16px;padding:16px;display:flex;flex-direction:column;gap:10px;box-shadow:0 2px 10px rgba(0,0,0,.06)}
.top{display:flex;gap:12px;align-items:center}.icon{width:60px;height:60px;border-radius:14px;color:#fff;font-weight:700;font-size:26px;display:flex;align-items:center;justify-content:center;flex:none}
.meta{min-width:0;display:flex;flex-direction:column;gap:3px;align-items:flex-start}h2{margin:0;font-size:17px}
.repo{color:var(--accent);text-decoration:none;font-size:14px;word-break:break-all}.pill{display:inline-block;background:var(--line);color:var(--text);border-radius:999px;padding:2px 10px;font-size:12px;margin:2px 4px 2px 0}
.tag{margin:0;color:var(--sub);font-size:14px}.facts{display:flex;gap:14px;flex-wrap:wrap;color:var(--sub);font-size:13px}
.btns{display:flex;gap:8px;flex-wrap:wrap}.btn{padding:9px 16px;border-radius:999px;background:var(--line);color:var(--accent);text-decoration:none;font-weight:600;font-size:14px}.btn.primary{background:var(--accent);color:#fff}
</style></head><body>
<header><h1>GitStore - Exported Catalog</h1>
<p class="sub">Exported ${esc(exportedAt.toLocaleString("en-US"))} · ${apps.length} IPA${apps.length === 1 ? "" : "s"}</p><div>${breakdown}</div></header>
<main class="grid">
${cards}
</main>
<script id="${DATA_ID}" type="application/json">${json}</script>
</body></html>`;
};

export const exportCatalogToHtml = async (): Promise<ExportResult> => {
  const { apps, releases } = useAppStore.getState();
  const items = apps.filter((a) => a.inCatalog);
  const base = { filename: EXPORT_FILENAME, count: items.length };
  if (items.length === 0) return { ...base, success: false, error: "The catalog has no cards to export." };
  try {
    const html = buildCatalogHtml(items, releases);
    if (process.env.EXPO_OS === "web") {
      const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = EXPORT_FILENAME;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return { ...base, success: true };
    }
    if (!(await Sharing.isAvailableAsync())) {
      return { ...base, success: false, error: "Sharing is not available on this device." };
    }
    const file = new File(getAppFolder(), EXPORT_FILENAME);
    if (file.exists) file.delete();
    file.create();
    file.write(html);
    await Sharing.shareAsync(file.uri, { mimeType: "text/html", UTI: "public.html", dialogTitle: "Save IPA catalog" });
    return { ...base, success: true };
  } catch (e) {
    console.warn("HTML export failed", e);
    return { ...base, success: false, error: e instanceof Error ? e.message : "Export failed." };
  }
};

const RESERVED = new Set([
  "explore", "pricing", "login", "features", "topics", "search", "settings", "site", "about", "apps", "orgs", "marketplace",
  "sponsors", "collections", "trending", "notifications", "pulls", "issues", "join", "signup", "contact", "security",
  "enterprise", "customer-stories", "readme", "new", "login", "sessions", "users", "events", "codespaces", "copilot",
  "premium-support", "resources", "solutions", "team", "github", "stars", "organizations", "mobile", "partners", "git-guides",
]);
const NON_REPO_NAMES = new Set(["issues", "pulls", "releases", "wiki", "stargazers"]);

const OWNER_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*)$/;
const REPO_RE = /^[a-zA-Z0-9_.-]+$/;

const decode = (s: string): string => s.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#47;/g, "/");

export const parseCatalogJson = (html: string): { apps: IndexedApp[]; releases: IpaRelease[] } | null => {
  const m = html.match(new RegExp(`<script[^>]*id=["']${DATA_ID}["'][^>]*>([\\s\\S]*?)</script>`, "i"));
  if (!m) return null;
  try {
    const data = JSON.parse(m[1]) as Partial<CatalogPayload>;
    if (!Array.isArray(data.apps) || !Array.isArray(data.releases)) return null;
    return { apps: data.apps, releases: data.releases };
  } catch (e) {
    console.warn("Embedded catalog JSON is invalid", e);
    return null;
  }
};

/** Extracts repositories and direct .ipa URLs from any HTML, text or markdown. */
export const extractGitHubLinks = (html: string): { repos: string[]; ipaUrls: string[] } => {
  const text = decode(html);
  const ipaUrls = new Set<string>();
  for (const m of text.matchAll(/https?:\/\/github\.com\/[^/\s"'<>]+\/[^/\s"'<>]+\/releases\/download\/[^"'\s<>)\]]+?\.ipa(?![A-Za-z0-9])/gi)) {
    ipaUrls.add(m[0]);
  }
  const repos = new Map<string, string>();
  const add = (owner: string, rawName: string) => {
    const name = rawName.replace(/\.git$/i, "").replace(/[.]+$/, "");
    if (!OWNER_RE.test(owner) || !REPO_RE.test(name) || !name) return;
    if (RESERVED.has(owner.toLowerCase()) || NON_REPO_NAMES.has(name.toLowerCase())) return;
    const key = `${owner}/${name}`.toLowerCase();
    if (!repos.has(key)) repos.set(key, `${owner}/${name}`);
  };
  for (const m of text.matchAll(/https?:\/\/(?:www\.)?github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)/gi)) add(m[1], m[2]);
  return { repos: [...repos.values()], ipaUrls: [...ipaUrls] };
};

const MAX_IMPORT_SCANS = 30;
const IMPORT_BATCH = 3;

/**
 * Scans HTML for embedded catalogs and GitHub links. Every repository is checked on GitHub and only
 * those with a real .ipa release of known size are added; the rest are counted as skipped.
 */
export const scanHtmlForGitHubLinks = async (html: string, category: string | null = null): Promise<ScanStats> => {
  const store = useAppStore.getState();
  const known = new Set(store.apps.map((a) => a.id));
  const items: ScanItem[] = [];
  const seen = new Set<string>();
  let skipped = 0;

  const embedded = parseCatalogJson(html);
  if (embedded) {
    for (const app of embedded.apps) {
      const releases = embedded.releases.filter((r) => r.appId === app.id);
      if (releases.length === 0 || seen.has(app.id)) continue;
      seen.add(app.id);
      items.push({ app: category ? { ...app, category } : app, releases });
    }
  }
  const restoredFromCatalog = filterValidItems(items).valid.length;

  const { repos, ipaUrls } = extractGitHubLinks(embedded ? html.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, " ") : html);
  const allRepos = new Map(repos.map((r) => [r.toLowerCase(), r]));
  for (const url of ipaUrls) {
    const m = url.match(/github\.com\/([^/]+)\/([^/]+)\//i);
    if (m && !allRepos.has(`${m[1]}/${m[2]}`.toLowerCase())) allRepos.set(`${m[1]}/${m[2]}`.toLowerCase(), `${m[1]}/${m[2]}`);
  }
  const token = activeToken(store) || undefined;
  const queue = [...allRepos.values()].filter((r) => !seen.has(repoToId(r)));
  skipped += Math.max(0, queue.length - MAX_IMPORT_SCANS);
  const targets = queue.slice(0, MAX_IMPORT_SCANS);
  for (let i = 0; i < targets.length; i += IMPORT_BATCH) {
    const batch = targets.slice(i, i + IMPORT_BATCH);
    const results = await Promise.allSettled(batch.map((r) => scanRepositoryAuto(r, token)));
    results.forEach((res, j) => {
      if (res.status === "rejected") {
        console.warn("Import scan failed", res.reason instanceof Error ? res.reason.message : "error");
        skipped += 1;
        return;
      }
      const item = res.value;
      if (seen.has(item.app.id)) return;
      seen.add(item.app.id);
      const name = batch[j].split("/")[1];
      item.app.category = category ?? inferCategory(name, [], item.app.description, "");
      items.push(item);
    });
  }

  const { valid, skipped: invalid } = filterValidItems(items);
  skipped += invalid;
  const fresh = valid.filter((i) => !known.has(i.app.id));
  if (valid.length > 0) store.addAll(valid);
  return {
    totalReposFound: allRepos.size,
    ipaLinksFound: ipaUrls.length,
    newCardsAdded: fresh.length,
    apps: fresh.map((i) => i.app),
    restoredFromCatalog,
    skippedCount: skipped,
  };
};
