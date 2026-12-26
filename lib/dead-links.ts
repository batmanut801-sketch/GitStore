import type { IndexedApp, IpaRelease } from "@/store/types";

const TIMEOUT_MS = 6000;
const BATCH_SIZE = 5;
const RANGE_HEADERS: Record<string, string> = { ["Range"]: "bytes=0-10" };

export type LinkState = "alive" | "dead" | "unknown";

export type DeadLinkProgress = (checked: number, total: number, dead: number) => void;

const isWellFormed = (url: string | undefined): url is string => {
  if (!url?.trim()) return false;
  try {
    const u = new URL(url.trim());
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
};

/** Only an explicit 404/410 or a malformed URL is dead; timeouts and network errors stay "unknown". */
export const checkLink = async (url: string | undefined): Promise<LinkState> => {
  if (!isWellFormed(url)) return "dead";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url.trim(), { method: "GET", headers: RANGE_HEADERS, signal: controller.signal });
    if (res.status === 404 || res.status === 410) return "dead";
    return "alive";
  } catch (e) {
    console.warn("Link check inconclusive", e);
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
};

/** Returns ids of apps whose latest download link is dead, checking a few URLs at a time. */
const newestUrl = (releases: IpaRelease[], appId: string): string | undefined =>
  releases
    .filter((r) => r.appId === appId)
    .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0]?.ipaUrl;

export const findDeadApps = async (
  apps: IndexedApp[],
  releases: IpaRelease[],
  onProgress?: DeadLinkProgress,
): Promise<string[]> => {
  const dead: string[] = [];
  let checked = 0;
  for (let i = 0; i < apps.length; i += BATCH_SIZE) {
    const batch = apps.slice(i, i + BATCH_SIZE);
    const states = await Promise.all(batch.map((a) => checkLink(newestUrl(releases, a.id))));
    states.forEach((st, j) => {
      if (st === "dead") dead.push(batch[j].id);
    });
    checked += batch.length;
    onProgress?.(checked, apps.length, dead.length);
  }
  return dead;
};
