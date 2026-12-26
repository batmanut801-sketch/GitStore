import { useCallback, useEffect, useRef, useState } from "react";
import { isRateLimitError, logGithubError, parseRepoInput, repoToId, scanRepositoryAuto } from "@/lib/github";
import { fetchSearchPageRepos } from "@/lib/github-html";
import { fallbackScanItems } from "@/lib/fallback-catalog";
import { filterValidItems } from "@/lib/ipa-validation";
import type { ScanItem } from "@/store/types";
import { activeToken, historyEntryFor, useAppStore } from "@/store/useAppStore";

const RESERVED = new Set([
  "search", "topics", "orgs", "settings", "login", "signup", "features", "marketplace", "explore", "sponsors",
  "about", "pricing", "notifications", "collections", "trending", "enterprise", "customer-stories", "readme",
  "security", "pulls", "issues", "codespaces", "apps", "new", "join", "users", "site", "contact",
]);

/** Keeps only owner/repo pairs that look like real repositories. */
export const toRepoName = (href: string): string | null => {
  const name = parseRepoInput(href.replace(/[?#].*$/, "").replace(/\/+$/, ""));
  if (!name) return null;
  const [owner] = name.split("/");
  return RESERVED.has(owner.toLowerCase()) ? null : name;
};

interface Options {
  active: boolean;
  query: string;
  onFound?: (appIds: string[]) => void;
}

/**
 * While the GitHub viewer is open: runs the name search in the background and scans any
 * repository the user scrolls past, adding every .ipa found to the catalog. Uses the saved token.
 */
export function useViewerAutoAdd({ active, query, onFound }: Options) {
  const [added, setAdded] = useState<string[]>([]);
  const [scanned, setScanned] = useState(0);
  const [skipped, setSkipped] = useState(0);
  const [alreadySkipped, setAlreadySkipped] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const seen = useRef(new Set<string>());
  const queue = useRef<string[]>([]);
  const running = useRef(false);
  const stopped = useRef(false);
  const onFoundRef = useRef(onFound);
  onFoundRef.current = onFound;
  const queryRef = useRef(query);
  queryRef.current = query;

  const record = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setAdded((prev) => Array.from(new Set([...prev, ...ids])));
    onFoundRef.current?.(ids);
  }, []);

  const drain = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current.length > 0 && !stopped.current) {
        const candidates = queue.current.splice(0, 3);
        const batch = candidates.filter((r) => !useAppStore.getState().shouldSkipRepoScan(r));
        setAlreadySkipped((n) => n + candidates.length - batch.length);
        if (batch.length === 0) continue;
        const token = activeToken(useAppStore.getState()) || undefined;
        const results = await Promise.allSettled(batch.map((r) => scanRepositoryAuto(r, token, queryRef.current)));
        const scannedItems: ScanItem[] = [];
        for (const r of results) {
          if (r.status === "fulfilled") {
            scannedItems.push(r.value);
            useAppStore.getState().recordScannedLink(historyEntryFor(r.value));
          } else logGithubError("Viewer repo scan failed", r.reason);
        }
        results.forEach((r, i) => {
          if (r.status === "rejected" && !isRateLimitError(r.reason)) {
            useAppStore.getState().recordScannedLink({ url: `https://github.com/${batch[i]}`, normalizedRepo: batch[i].toLowerCase(), status: "error" });
          }
        });
        const { valid, skipped } = filterValidItems(scannedItems);
        setScanned((n) => n + batch.length);
        setSkipped((n) => n + skipped + (batch.length - scannedItems.length));
        useAppStore.getState().addAll(valid);
        record(valid.map((i) => i.app.id));
      }
    } catch (e) {
      logGithubError("Viewer auto-add stopped", e);
    } finally {
      running.current = false;
    }
  }, [record]);

  /** Called with hrefs or owner/repo names detected on the page. */
  const offerLinks = useCallback(
    (links: string[]) => {
      for (const link of links) {
        const name = toRepoName(link);
        if (!name || seen.current.has(name.toLowerCase())) continue;
        seen.current.add(name.toLowerCase());
        queue.current.push(name);
      }
      void drain();
    },
    [drain],
  );

  useEffect(() => {
    if (!active || !query) return;
    stopped.current = false;
    seen.current = new Set();
    queue.current = [];
    setAdded([]);
    setScanned(0);
    setSkipped(0);
    setAlreadySkipped(0);
    setMessage(null);
    return () => {
      stopped.current = true;
      queue.current = [];
    };
  }, [active, query]);

  return { added, scanned, skipped, alreadySkipped, message, offerLinks, markAdded: record };
}

/** Normalised app id for an owner/repo string, to match against the added list. */
export const idForRepo = (repo: string): string => repoToId(repo);

/**
 * Background Auto-Add for a search term without a viewer: seeds the catalog matches and
 * adds a card for every repository on the first GitHub result pages. Returns the new app ids.
 */
export async function autoAddForQuery(term: string, pages = 2): Promise<string[]> {
  const query = term.trim();
  if (!query) return [];
  const ids: string[] = [];
  try {
    const seeded = fallbackScanItems(query);
    useAppStore.getState().addAll(seeded);
    ids.push(...filterValidItems(seeded).valid.map((i) => i.app.id));
    for (let page = 1; page <= pages; page++) {
      const res = await fetchSearchPageRepos(query, page);
      if (res.error || res.repos.length === 0) break;
      const items: ScanItem[] = [];
      const todo = res.repos.filter((r) => !useAppStore.getState().shouldSkipRepoScan(r));
      for (let i = 0; i < todo.length; i += 3) {
        const batch = todo.slice(i, i + 3);
        const token = activeToken(useAppStore.getState()) || undefined;
        const results = await Promise.allSettled(batch.map((r) => scanRepositoryAuto(r, token, query)));
        results.forEach((r) => {
          if (r.status === "rejected") logGithubError("Background auto-add scan failed", r.reason);
          if (r.status === "fulfilled") {
            items.push(r.value);
            useAppStore.getState().recordScannedLink(historyEntryFor(r.value));
          }
        });
      }
      const { valid } = filterValidItems(items);
      useAppStore.getState().addAll(items);
      ids.push(...valid.map((i) => i.app.id));
      if (!res.hasMore) break;
    }
  } catch (e) {
    logGithubError("Background auto-add stopped", e);
  }
  return Array.from(new Set(ids));
}
