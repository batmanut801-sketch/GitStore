export type DepthPreset = "quick" | "standard" | "deep" | "exhaustive" | "custom";

export interface ScanDepth {
  /** How many monitored topics Deep Scan covers. */
  topics: number;
  /** Search result pages read for each topic (30 repositories a page). */
  pagesPerTopic: number;
  /** Releases read for each repository (GitHub allows up to 100). */
  releasesPerRepo: number;
}

export const DEPTH_LIMITS = { topics: { min: 1, max: 40 }, pagesPerTopic: { min: 1, max: 10 }, releasesPerRepo: { min: 5, max: 100 } } as const;

export const DEPTH_PRESETS: { id: Exclude<DepthPreset, "custom">; label: string; hint: string; depth: ScanDepth }[] = [
  { id: "quick", label: "Quick", hint: "5 topics · 1 page · 10 releases", depth: { topics: 5, pagesPerTopic: 1, releasesPerRepo: 10 } },
  { id: "standard", label: "Standard", hint: "8 topics · 3 pages · 30 releases", depth: { topics: 8, pagesPerTopic: 3, releasesPerRepo: 30 } },
  { id: "deep", label: "Deep", hint: "12 topics · 5 pages · 50 releases", depth: { topics: 12, pagesPerTopic: 5, releasesPerRepo: 50 } },
  { id: "exhaustive", label: "Exhaustive", hint: "All topics · 10 pages · 100 releases", depth: { topics: 40, pagesPerTopic: 10, releasesPerRepo: 100 } },
];

export const DEFAULT_PRESET: DepthPreset = "deep";
export const DEFAULT_DEPTH: ScanDepth = DEPTH_PRESETS[2].depth;

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, Math.floor(n) || min));

export const clampDepth = (d: Partial<ScanDepth>, base: ScanDepth = DEFAULT_DEPTH): ScanDepth => ({
  topics: clamp(d.topics ?? base.topics, DEPTH_LIMITS.topics.min, DEPTH_LIMITS.topics.max),
  pagesPerTopic: clamp(d.pagesPerTopic ?? base.pagesPerTopic, DEPTH_LIMITS.pagesPerTopic.min, DEPTH_LIMITS.pagesPerTopic.max),
  releasesPerRepo: clamp(d.releasesPerRepo ?? base.releasesPerRepo, DEPTH_LIMITS.releasesPerRepo.min, DEPTH_LIMITS.releasesPerRepo.max),
});

/** Releases that may carry files before a repository is considered fully read. */
export const tagsWithFilesFor = (releasesPerRepo: number): number => Math.max(3, Math.min(20, Math.round(releasesPerRepo / 5)));

/** Direct download links in release notes whose path ends with one of the extensions (e.g. [".ipa"]). */
export const extractFileLinks = (body: string | null | undefined, extensions: string[]): { url: string; name: string }[] => {
  if (!body || extensions.length === 0) return [];
  const out = new Map<string, string>();
  const re = /https?:\/\/[^\s<>()"'\][`]+/gi;
  for (const m of body.match(re) ?? []) {
    const url = m.replace(/[.,;:!?]+$/, "");
    const path = url.split(/[?#]/)[0].toLowerCase();
    if (!extensions.some((e) => path.endsWith(e))) continue;
    const name = decodeURIComponent(url.split(/[?#]/)[0].split("/").pop() ?? "");
    if (name) out.set(url, name);
  }
  return [...out.entries()].map(([url, name]) => ({ url, name }));
};
