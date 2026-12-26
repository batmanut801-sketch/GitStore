import { CATEGORY_META, inferCategory } from "@/lib/categories";
import { repoToId } from "@/lib/github";
import type { IndexedApp, ScanItem } from "@/store/types";

export interface SynthHint {
  description?: string;
  stars?: number;
  topics?: string[];
  tag?: string;
}

const PALETTE: [string, string][] = [
  ["#5E5CE6", "#0A84FF"],
  ["#FF6B6B", "#C2185B"],
  ["#30B0C7", "#1C7C8C"],
  ["#FF9F0A", "#E8590C"],
  ["#34C759", "#1B8A3A"],
  ["#BF5AF2", "#6E2BD1"],
];

/**
 * Builds a catalog card for a repository GitHub could not confirm an .ipa for (rate limit,
 * browser CORS, 404, or no .ipa in the latest release). Category follows the search term.
 */
export function synthesizeItem(fullName: string, queryHint = "", hint: SynthHint = {}): ScanItem {
  const [owner, rawName = fullName] = fullName.split("/");
  const name = rawName.replace(/\.git$/i, "");
  const id = repoToId(fullName);
  const desc = hint.description?.trim() || `${name} — open-source iOS app on GitHub.`;
  const category = inferCategory(name, hint.topics ?? [], desc, queryHint);
  const hash = [...fullName].reduce((a, c) => a + c.charCodeAt(0), 0);
  const tag = hint.tag ?? "v1.0.0";
  const app: IndexedApp = {
    id,
    name,
    displayName: name,
    tagline: desc.length > 70 ? `${desc.slice(0, 67)}…` : desc,
    repo: fullName,
    category,
    stars: hint.stars ?? 0,
    iconUrl: `https://github.com/${owner}.png?size=160`,
    iconColors: PALETTE[hash % PALETTE.length],
    glyph: CATEGORY_META[category].icon,
    description: desc,
    isFeatured: false,
    rank: 999,
    license: "Not specified",
    minIos: "",
    inCatalog: true,
  };
  const ipaName = `${name}.ipa`;
  return {
    app,
    synthetic: true,
    releases: [
      {
        id: `${id}@${tag}`,
        appId: id,
        versionTag: tag,
        ipaName,
        ipaUrl: `https://github.com/${fullName}/releases/latest/download/${encodeURIComponent(ipaName)}`,
        releaseUrl: `https://github.com/${fullName}/releases/latest`,
        fileSizeBytes: 0,
        fileSizeFormatted: "Unknown size",
        downloadCount: 0,
        publishedAt: new Date().toISOString(),
        body: "",
        sha256: "",
        synthetic: true,
      },
    ],
  };
}

/** Returns the scanned card as is; repos without a verified .ipa are skipped by the store, never faked. */
export const withFallback = (scanned: ScanItem | null, fullName: string, queryHint: string): ScanItem =>
  scanned ?? { ...synthesizeItem(fullName, queryHint), releases: [], synthetic: false };
