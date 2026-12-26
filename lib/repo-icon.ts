const API = "https://api.github.com";
const RAW = "https://raw.githubusercontent.com";
const TIMEOUT_MS = 6000;
const ICON_DIRS = /^(assets|resources|images|img|art|docs|icons?|public)$/i;
const ICON_NAME = /^(app[-_ ]?icon|icon|logo)([-_ .]?\d+)?\.(png|jpe?g)$/i;

interface Entry {
  name: string;
  type: string;
  path: string;
}

const list = async (fullName: string, dir: string): Promise<Entry[]> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API}/repos/${fullName}/contents/${dir}`, {
      headers: { Accept: "application/vnd.github+json" },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data: unknown = await res.json();
    return Array.isArray(data) ? (data as Entry[]) : [];
  } catch (e) {
    console.warn("Repository listing failed", e instanceof Error ? e.message : "error");
    return [];
  } finally {
    clearTimeout(timer);
  }
};

const pick = (entries: Entry[]): Entry | undefined => {
  const files = entries.filter((e) => e.type === "file" && ICON_NAME.test(e.name));
  return files.find((e) => /icon/i.test(e.name)) ?? files[0];
};

const rawUrl = (fullName: string, path: string): string =>
  `${RAW}/${fullName}/HEAD/${path.split("/").map(encodeURIComponent).join("/")}`;

interface TreeEntry {
  path: string;
  type: string;
  size?: number;
}

const SKIP_PATH = /(^|\/)(Pods|Carthage|node_modules|build|DerivedData|\.build|Tests?)(\/|$)/i;
const PNG = /\.(png|jpe?g)$/i;

const fetchTree = async (fullName: string): Promise<TreeEntry[]> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${API}/repos/${fullName}/git/trees/HEAD?recursive=1`, {
      headers: { Accept: "application/vnd.github+json" },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data: unknown = await res.json();
    const tree = (data as { tree?: TreeEntry[] }).tree;
    return Array.isArray(tree) ? tree.filter((t) => t.type === "blob" && !SKIP_PATH.test(t.path)) : [];
  } catch (e) {
    console.warn("Repository tree failed", e instanceof Error ? e.message : "error");
    return [];
  } finally {
    clearTimeout(timer);
  }
};

const fetchText = async (fullName: string, path: string): Promise<string | null> => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(rawUrl(fullName, path), { signal: ctrl.signal });
    if (!res.ok) return null;
    const text = await res.text();
    return text.length > 400_000 ? null : text;
  } catch (e) {
    console.warn("Repository file read failed", e instanceof Error ? e.message : "error");
    return null;
  } finally {
    clearTimeout(timer);
  }
};

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);
const byDepth = (a: string, b: string): number => a.split("/").length - b.split("/").length || a.length - b.length;
const normalize = (path: string): string => path.replace(/^\.?\//, "").replace(/\/\.\//g, "/");

const biggest = (files: TreeEntry[]): TreeEntry | undefined =>
  files.reduce<TreeEntry | undefined>((best, f) => (!best || (f.size ?? 0) > (best.size ?? 0) ? f : best), undefined);

/** Icon path named by app.json (expo.icon, expo.ios.icon or icon). */
export const iconFromAppJson = (text: string): string | null => {
  try {
    const json = JSON.parse(text) as { icon?: unknown; expo?: { icon?: unknown; ios?: { icon?: unknown } } };
    const candidates = [json.expo?.icon, json.expo?.ios?.icon, json.icon];
    const hit = candidates.find((c): c is string => typeof c === "string" && PNG.test(c));
    return hit ? normalize(hit) : null;
  } catch {
    return null;
  }
};

/** File name of the largest image listed in an appiconset's Contents.json. */
export const largestFromContents = (text: string): string[] => {
  try {
    const json = JSON.parse(text) as { images?: { filename?: string; size?: string; scale?: string }[] };
    const scored = (json.images ?? [])
      .filter((i) => typeof i.filename === "string")
      .map((i) => ({
        name: i.filename as string,
        score: (parseFloat(i.size ?? "0") || 0) * (parseFloat(i.scale ?? "1") || 1),
      }))
      .sort((a, b) => b.score - a.score);
    return scored.map((s) => s.name);
  } catch {
    return [];
  }
};

/** Icon base names and icon-set name declared in an Info.plist. */
export const iconNamesFromPlist = (text: string): { files: string[]; setName: string | null } => {
  const files = new Set<string>();
  const arrays = text.matchAll(/<key>CFBundleIconFiles<\/key>\s*<array>([\s\S]*?)<\/array>/g);
  for (const m of arrays) {
    for (const s of m[1].matchAll(/<string>([^<]+)<\/string>/g)) files.add(s[1].trim());
  }
  const single = text.match(/<key>CFBundleIconName<\/key>\s*<string>([^<]+)<\/string>/);
  return { files: [...files], setName: single ? single[1].trim() : null };
};

const fromAppIconSet = async (fullName: string, tree: TreeEntry[], setName?: string): Promise<string | null> => {
  const wanted = setName ? new RegExp(`(^|/)${setName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.appiconset/`, "i") : /(^|\/)AppIcon[^/]*\.appiconset\//i;
  const inSet = tree.filter((t) => wanted.test(t.path)).map((t) => t.path);
  if (inSet.length === 0) return null;
  const dirs = [...new Set(inSet.map(dirOf))].sort(byDepth);
  const dir = dirs[0];
  const images = tree.filter((t) => t.path.startsWith(dir) && PNG.test(t.path) && !t.path.slice(dir.length).includes("/"));
  const contents = inSet.find((p) => p === `${dir}Contents.json`);
  if (contents) {
    const text = await fetchText(fullName, contents);
    const names = text ? largestFromContents(text) : [];
    for (const n of names) {
      const hit = images.find((i) => i.path === `${dir}${n}`);
      if (hit) return rawUrl(fullName, hit.path);
    }
  }
  const best = biggest(images);
  return best ? rawUrl(fullName, best.path) : null;
};

const fromPlist = async (fullName: string, tree: TreeEntry[]): Promise<string | null> => {
  const plists = tree.map((t) => t.path).filter((p) => /(^|\/)Info\.plist$/.test(p)).sort(byDepth).slice(0, 2);
  for (const plist of plists) {
    const text = await fetchText(fullName, plist);
    if (!text) continue;
    const { files, setName } = iconNamesFromPlist(text);
    if (setName) {
      const viaSet = await fromAppIconSet(fullName, tree, setName);
      if (viaSet) return viaSet;
    }
    for (const base of files) {
      const stem = base.replace(PNG, "").toLowerCase();
      const matches = tree.filter((t) => PNG.test(t.path) && t.path.split("/").pop()?.toLowerCase().startsWith(stem));
      const best = biggest(matches);
      if (best) return rawUrl(fullName, best.path);
    }
  }
  return null;
};

const fromAppJson = async (fullName: string, tree: TreeEntry[]): Promise<string | null> => {
  const configs = tree.map((t) => t.path).filter((p) => /(^|\/)app\.json$/.test(p)).sort(byDepth).slice(0, 2);
  for (const cfg of configs) {
    const text = await fetchText(fullName, cfg);
    const icon = text ? iconFromAppJson(text) : null;
    if (!icon) continue;
    const path = `${dirOf(cfg)}${icon}`;
    if (tree.some((t) => t.path === path)) return rawUrl(fullName, path);
  }
  return null;
};

/** App icon found in the repository: an icon image in the root or asset folders, app.json, an AppIcon.appiconset or Info.plist; as a raw.githubusercontent.com URL, null when none exists. */
export const findRepoIcon = async (fullName: string): Promise<string | null> => {
  const root = await list(fullName, "");
  const hit = pick(root);
  if (hit) return rawUrl(fullName, hit.path);
  const dirs = root.filter((e) => e.type === "dir" && ICON_DIRS.test(e.name)).slice(0, 3);
  const nested = await Promise.all(dirs.map((d) => list(fullName, d.path)));
  for (const entries of nested) {
    const found = pick(entries);
    if (found) return rawUrl(fullName, found.path);
  }
  const tree = await fetchTree(fullName);
  if (tree.length === 0) return null;
  return (
    (await fromAppJson(fullName, tree)) ?? (await fromAppIconSet(fullName, tree)) ?? (await fromPlist(fullName, tree))
  );
};
