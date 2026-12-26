import { setBrowseList } from "@/lib/browse";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as Linking from "expo-linking";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SuggestionsIoModal } from "@/components/suggestions-io-modal";
import { NewSuggestionModal } from "@/components/new-suggestion-modal";
import { NewCategoryModal } from "@/components/category-picker";
import { GithubTokenSheet, TokenPill } from "@/components/github-token-sheet";
import { GithubViewer } from "@/components/github-viewer";
import { useSideload } from "@/components/sideload-sheet";
import { AppIcon, AutoAddToggle, AutoPageToggle, CategoryBadge, EmptyState, GetButton, RemoveButton, ScreenTitle, useRemoveApp } from "@/components/ui";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { formatCount, formatDate } from "@/lib/format";
import { FileTypeManager } from "@/components/file-type-manager";
import { FileTypeBadge } from "@/components/file-type-badge";
import { filterOptions, releaseFileType } from "@/lib/file-types";
import { type AppWithRelease, useCatalog } from "@/lib/hooks";
import { MAX_SEARCH_PAGES } from "@/lib/search-limits";
import { MIN_REMOTE_QUERY, type BackgroundSearchProgress, type ManualPageResult, runBackgroundSearch, runManualPage, searchCatalog } from "@/lib/search";
import { activeToken, DEFAULT_SUGGESTED_SEARCHES, getAllCategories, latestRelease, useAppStore } from "@/store/useAppStore";

const DEBOUNCE_MS = 600;
const MAX_PAGES = 1;
const MAX_MANUAL_PAGE = MAX_SEARCH_PAGES;
const STAR_OPTIONS = [
  { value: 0, label: "All" },
  { value: 50, label: "50+" },
  { value: 100, label: "100+" },
  { value: 500, label: "500+" },
  { value: 1000, label: "1k+" },
] as const;

export default function SearchScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const openSideload = useSideload();
  const fileTypeFilter = useAppStore((st) => st.fileTypeFilter);
  const setFileTypeFilter = useAppStore((st) => st.setFileTypeFilter);
  const fileTypes = useAppStore((st) => st.fileTypes);
  const typeOptions = useMemo(() => filterOptions(fileTypes), [fileTypes]);
  const hideBeta = useAppStore((st) => st.hidePrereleases);
  const setHideBeta = useAppStore((st) => st.setHidePrereleases);
  const minStars = useAppStore((st) => st.minStarsFilter);
  const setMinStars = useAppStore((st) => st.setMinStarsFilter);
  const catalog = useCatalog(fileTypeFilter, hideBeta);
  const token = useAppStore(activeToken);
  const apps = useAppStore((st) => st.apps);
  const releases = useAppStore((st) => st.releases);
  const autoAdd = useAppStore((st) => st.autoAdd);
  const setAutoAdd = useAppStore((st) => st.setAutoAdd);
  const autoPage = useAppStore((st) => st.autoPage);
  const setAutoPage = useAppStore((st) => st.setAutoPage);
  const autoPageMax = useAppStore((st) => st.autoPageMax);
  const setAutoPageMax = useAppStore((st) => st.setAutoPageMax);
  const autoDelay = useAppStore((st) => st.autoAdvanceDelaySeconds);
  const setAutoDelay = useAppStore((st) => st.setAutoAdvanceDelaySeconds);
  const autoAddedCount = useAppStore((st) => st.autoAddedCount);
  const skippedCount = useAppStore((st) => st.skippedCount);
  const skipNote = skippedCount > 0 ? ` · ${skippedCount} skipped (no matching file / unknown size)` : "";
  const customCategories = useAppStore((st) => st.customCategories);
  const targetCategory = useAppStore((st) => st.targetCategory);
  const setTargetCategory = useAppStore((st) => st.setTargetCategory);
  const [newCatOpen, setNewCatOpen] = useState(false);
  const customSuggested = useAppStore((st) => st.customSuggestedSearches);
  const removeSuggestedSearch = useAppStore((st) => st.removeSuggestedSearch);
  const resetSuggestedSearches = useAppStore((st) => st.resetSuggestedSearches);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [ioOpen, setIoOpen] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const targetChoices = useMemo(() => getAllCategories(customCategories).filter((c) => c !== "All"), [customCategories]);
  const openSource = useCallback(async (repo: string) => {
    try {
      await Linking.openURL(`https://github.com/${repo}`);
      setLinkError(null);
    } catch (e) {
      console.warn("Open source failed", e);
      setLinkError(`Could not open github.com/${repo}.`);
    }
  }, []);
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [tokenOpen, setTokenOpen] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerIds, setViewerIds] = useState<string[]>([]);
  const [progress, setProgress] = useState<BackgroundSearchProgress | null>(null);
  const [searching, setSearching] = useState(false);
  const [foundIds, setFoundIds] = useState<string[]>([]);
  const runRef = useRef<{ cancelled: boolean }>({ cancelled: false });
  const manualRunRef = useRef<{ cancelled: boolean }>({ cancelled: false });
  const [manual, setManual] = useState<ManualState | null>(null);
  const [crawl, setCrawl] = useState<{ page: number; max: number; added: number; wait?: number } | null>(null);
  const [crawlNote, setCrawlNote] = useState<string | null>(null);
  const crawlRef = useRef<{ cancelled: boolean; timer: ReturnType<typeof setTimeout> | null }>({ cancelled: true, timer: null });

  const stopCrawl = useCallback((note?: string) => {
    crawlRef.current.cancelled = true;
    if (crawlRef.current.timer) clearTimeout(crawlRef.current.timer);
    crawlRef.current.timer = null;
    manualRunRef.current.cancelled = true;
    setCrawl(null);
    setManual((m) => (m?.loading ? { ...m, loading: false } : m));
    if (note) setCrawlNote(note);
  }, []);
  useEffect(() => () => stopCrawl(), [stopCrawl]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [query]);

  const activeQ = debounced.trim();

  const startSearch = useCallback(
    async (term: string) => {
      runRef.current.cancelled = true;
      const run = { cancelled: false };
      runRef.current = run;
      setFoundIds([]);
      setProgress(null);
      if (term.length < MIN_REMOTE_QUERY) {
        setSearching(false);
        return;
      }
      setSearching(true);
      try {
        const result = await runBackgroundSearch({
          term,
          token: token || undefined,
          signal: run,
          maxPages: MAX_PAGES,
          onProgress: (p) => !run.cancelled && setProgress(p),
          onFound: (ids) => !run.cancelled && setFoundIds((prev) => Array.from(new Set([...prev, ...ids]))),
        });
        if (result.error) console.warn("Background search note", result.error);
      } catch (e) {
        console.warn("Background search failed", e instanceof Error ? e.message : "error");
      } finally {
        if (!run.cancelled) setSearching(false);
      }
    },
    [token],
  );

  const manualTerm = manual?.term ?? null;
  useEffect(() => {
    if (manualTerm !== null && manualTerm === activeQ) {
      runRef.current.cancelled = true;
      queueMicrotask(() => setSearching(false));
      return;
    }
    const timer = setTimeout(() => void startSearch(activeQ), 0);
    return () => {
      clearTimeout(timer);
      runRef.current.cancelled = true;
    };
  }, [activeQ, manualTerm, startSearch]);

  const loadManualPage = useCallback(
    async (term: string, page: number) => {
      manualRunRef.current.cancelled = true;
      const run = { cancelled: false };
      manualRunRef.current = run;
      setManual((m) => ({ term, page, loading: true, pages: m?.term === term ? m.pages : {} }));
      let res: ManualPageResult;
      try {
        res = await runManualPage({ term, page, token: token || undefined, signal: run });
      } catch (e) {
        console.warn("Manual search failed", e instanceof Error ? e.message : "error");
        res = { page, appIds: [], scanned: 0, skippedAlreadyScannedCount: 0, hasMore: false, limited: null, message: null, error: null };
      }
      if (run.cancelled) return;
      setManual((m) =>
        m && m.term === term
          ? { ...m, page, loading: false, pages: { ...m.pages, [page]: res } }
          : m,
      );
    },
    [token],
  );

  const crawlEnabled = autoPage && autoAdd;
  const crawlFrom = useCallback(
    async (term: string) => {
      stopCrawl();
      setCrawlNote(null);
      const ctl: { cancelled: boolean; timer: ReturnType<typeof setTimeout> | null } = { cancelled: false, timer: null };
      crawlRef.current = ctl;
      const max = autoPageMax > 0 ? autoPageMax : Number.POSITIVE_INFINITY;
      
      const added = new Set<string>();
      let reason = `Auto-advance finished · ${Number.isFinite(max) ? `${max} page${max === 1 ? "" : "s"} requested` : "all pages"}`;
      try {
        for (let page = 1; page <= max; page += 1) {
          if (ctl.cancelled) return;
          setCrawl({ page, max, added: added.size });
          const run = { cancelled: false };
          manualRunRef.current.cancelled = true;
          manualRunRef.current = run;
          setManual((m) => ({ term, page, loading: true, pages: m?.term === term ? m.pages : {} }));
          const res = await runManualPage({ term, page, token: token || undefined, signal: run });
          if (ctl.cancelled) return;
          for (const id of res.appIds) added.add(id);
          setManual((m) => (m && m.term === term ? { ...m, page, loading: false, pages: { ...m.pages, [page]: res } } : m));
          setCrawl({ page, max, added: added.size });
          if (res.limited) {
            reason = `Stopped on page ${page}: GitHub rate limit reached. ${token ? "Wait a few minutes before resuming." : "Add a GitHub token (top right) for a higher limit."}`;
            break;
          }
          if (res.error) {
            reason = `Stopped on page ${page}: ${res.error}`;
            break;
          }
          if (!res.hasMore || res.scanned === 0) {
            reason = `Auto-advance finished · no more results after page ${page}`;
            break;
          }
          if (page < max) {
            for (let left = autoDelay; left > 0; left -= 1) {
              setCrawl({ page, max, added: added.size, wait: left });
              await new Promise<void>((resolve) => {
                ctl.timer = setTimeout(resolve, 1000);
              });
              ctl.timer = null;
              if (ctl.cancelled) return;
            }
          }
        }
        if (!ctl.cancelled) setCrawlNote(`${reason} · ${added.size} file${added.size === 1 ? "" : "s"} added`);
      } catch (e) {
        console.error("Auto-advance failed", e);
        if (!ctl.cancelled) setCrawlNote("Auto-advance stopped because of an unexpected error.");
      } finally {
        if (!ctl.cancelled) {
          setCrawl(null);
          setManual((m) => (m?.loading ? { ...m, loading: false } : m));
        }
      }
    },
    [autoPageMax, autoDelay, token, stopCrawl],
  );

  useEffect(() => {
    if (!crawlEnabled && crawlRef.current.cancelled === false) stopCrawl("Auto-advance stopped.");
  }, [crawlEnabled, stopCrawl]);

  const openViewer = useCallback(() => {
    const term = query.trim();
    if (!term) return;
    runRef.current.cancelled = true;
    setSearching(false);
    setViewerIds([]);
    setDebounced(term);
    setViewerOpen(true);
  }, [query]);

  const closeViewer = useCallback((ids: string[]) => {
    setViewerIds(ids);
    setViewerOpen(false);
  }, []);

  const manualSearch = useCallback(() => {
    const term = query.trim();
    if (term.length < MIN_REMOTE_QUERY) return;
    runRef.current.cancelled = true;
    setSearching(false);
    setDebounced(term);
    setCrawlNote(null);
    if (crawlEnabled) void crawlFrom(term);
    else void loadManualPage(term, 1);
  }, [query, loadManualPage, crawlEnabled, crawlFrom]);

  const goToPage = useCallback(
    (page: number) => {
      if (!manual || manual.loading || crawl || page < 1 || page > MAX_MANUAL_PAGE) return;
      void loadManualPage(manual.term, page);
    },
    [manual, crawl, loadManualPage],
  );

  const onChangeQuery = useCallback((text: string) => {
    setQuery(text);
    if (text.trim() !== manualTerm) {
      stopCrawl();
      setCrawlNote(null);
      manualRunRef.current.cancelled = true;
      setManual(null);
    }
  }, [manualTerm, stopCrawl]);

  const pickSuggestion = useCallback((term: string) => {
    setQuery(term);
    setDebounced(term);
  }, []);

  const clear = useCallback(() => {
    stopCrawl();
    setCrawlNote(null);
    manualRunRef.current.cancelled = true;
    setManual(null);
    setQuery("");
    setDebounced("");
  }, [stopCrawl]);

  const rawResults = useMemo(() => {
    const withViewer = (list: AppWithRelease[]): AppWithRelease[] => {
      const have = new Set(list.map((h) => h.app.id));
      for (const id of viewerIds) {
        const app = apps.find((a) => a.id === id);
        const release = latestRelease(releases, id, fileTypeFilter, hideBeta);
        if (app && release && !have.has(id)) list.push({ app, release });
      }
      return list;
    };
    if (manual) {
      const ids = manual.pages[manual.page]?.appIds ?? [];
      return withViewer(
        ids.flatMap((id): AppWithRelease[] => {
          const app = apps.find((a) => a.id === id);
          const release = latestRelease(releases, id, fileTypeFilter, hideBeta);
          return app && release ? [{ app, release }] : [];
        }),
      );
    }
    const hits: AppWithRelease[] = searchCatalog(catalog, debounced);
    const ids = new Set(hits.map((h) => h.app.id));
    for (const id of foundIds) {
      const app = apps.find((a) => a.id === id);
      const release = latestRelease(releases, id, fileTypeFilter, hideBeta);
      if (app && release && !ids.has(id)) hits.push({ app, release });
    }
    return withViewer(hits);
  }, [manual, catalog, debounced, foundIds, apps, releases, viewerIds, fileTypeFilter, hideBeta]);
  const starFiltered = useMemo(() => (minStars > 0 ? rawResults.filter((x) => x.app.stars >= minStars) : rawResults), [rawResults, minStars]);

  const results = starFiltered;
  const uniqueResults = useMemo(() => results.filter((x, i, all) => all.findIndex((y) => y.app.id === x.app.id) === i), [results]);
  const openApp = useCallback(
    (id: string) => {
      setBrowseList(uniqueResults.map((x) => x.app.id));
      router.push({ pathname: "/app/[id]", params: { id } });
    },
    [router, uniqueResults],
  );
  const selectTarget = useCallback((c: string) => setTargetCategory(c), [setTargetCategory]);

  const fileWord = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
  const manualRes = manual?.pages[manual.page];
  const manualStatus = (() => {
    if (!manual) return null;
    if (manual.loading) return `Scanning Page ${manual.page} of GitHub results for “${manual.term}”…`;
    if (!manualRes) return null;
    if (manualRes.scanned === 0) return "Reached end of results";
    const already = manualRes.skippedAlreadyScannedCount > 0 ? ` · ${manualRes.skippedAlreadyScannedCount} already scanned & skipped` : "";
    const tail = manual.page < MAX_MANUAL_PAGE ? "" : " · Reached end of results";
    return `Page ${manual.page} loaded · ${fileWord(manualRes.appIds.length)} found, auto-added to cards${skipNote}${already}${tail}`;
  })();
  const status = crawl
    ? `Automating Search · Scanning Page ${crawl.page}${Number.isFinite(crawl.max) ? ` of ${crawl.max}` : " · all pages"}${crawl.wait ? ` · waiting ${crawl.wait}s` : "..."} (${crawl.added} file${crawl.added === 1 ? "" : "s"} added so far)`
    : crawlNote && manual
    ? crawlNote
    : manual
    ? manualStatus
    : searching
    ? `Scanning page ${progress?.page ?? 1}… Found ${progress?.found ?? 0} file${progress?.found === 1 ? "" : "s"}`
    : progress
      ? `Scan complete · ${progress.scanned} repos checked · ${progress.found} file${progress.found === 1 ? "" : "s"} ${autoAdd ? "auto-added to catalog" : "found"}${skipNote}${progress.skippedAlreadyScannedCount > 0 ? ` · ${progress.skippedAlreadyScannedCount} already scanned & skipped` : ""}`
      : null;
  const busy = searching || manual?.loading === true;
  const pageNumbers = manual ? pageWindow(manual.page, MAX_MANUAL_PAGE) : [];

  return (
    <>
      <ScrollView style={styles.root} contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 100, gap: 12 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        <ScreenTitle title="Search" right={<View style={styles.pillWrap}><TokenPill onPress={() => setTokenOpen(true)} /></View>} />
        <View style={styles.bar}>
          <Ionicons name="search" size={18} color={Colors.sub} />
          <TextInput
            value={query}
            onChangeText={onChangeQuery}
            onSubmitEditing={manualSearch}
            placeholder="Apps, developers, categories, tags"
            placeholderTextColor={Colors.sub}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            accessibilityLabel="Search indexed packages"
            style={styles.input}
          />
          {query ? (
            <Pressable onPress={clear} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear search">
              <Ionicons name="close-circle" size={18} color={Colors.sub} />
            </Pressable>
          ) : null}
        </View>

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.filterRow} keyboardShouldPersistTaps="handled" accessibilityLabel="File type filter">
          {typeOptions.map((o) => {
            const on = fileTypeFilter === o.value;
            return (
              <Pressable key={o.value} onPress={() => setFileTypeFilter(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }} style={[styles.tChip, on && styles.tChipOn]}>
                <Text style={[styles.tChipText, on && styles.tChipTextOn]}>{o.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <FileTypeManager />

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.filterRow} keyboardShouldPersistTaps="handled" accessibilityLabel="Minimum stars filter">
          {STAR_OPTIONS.map((o) => {
            const on = minStars === o.value;
            return (
              <Pressable key={o.value} onPress={() => setMinStars(o.value)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Minimum stars: ${o.label}`} style={[styles.tChip, styles.starChip, on && o.value > 0 && styles.starChipOn, on && o.value === 0 && styles.tChipOn]}>
                <Ionicons name="star" size={12} color={on ? (o.value > 0 ? "#B26A00" : "#fff") : Colors.star} />
                <Text style={[styles.tChipText, on && (o.value > 0 ? styles.starTextOn : styles.tChipTextOn)]}>{o.label}</Text>
              </Pressable>
            );
          })}
          <Pressable onPress={() => setHideBeta(!hideBeta)} accessibilityRole="switch" accessibilityState={{ checked: hideBeta }} accessibilityLabel="Stable only, hide betas and pre-releases" style={[styles.tChip, styles.starChip, hideBeta && styles.stableOn]}>
            <Ionicons name="flask" size={13} color={hideBeta ? "#fff" : Colors.sub} />
            <Text style={[styles.tChipText, hideBeta && styles.tChipTextOn]}>{hideBeta ? "Stable Only" : "Hide Betas"}</Text>
          </Pressable>
        </ScrollView>

        <View style={styles.pad}>
          <Pressable
            onPress={manualSearch}
            disabled={query.trim().length < MIN_REMOTE_QUERY || busy}
            accessibilityRole="button"
            accessibilityLabel="Manual Search on GitHub"
            style={[styles.manualBtn, (query.trim().length < MIN_REMOTE_QUERY || busy) && { opacity: 0.5 }]}
          >
            <Ionicons name="logo-github" size={18} color="#fff" />
            <Text style={styles.manualText}>{manual?.loading ? "Searching GitHub…" : "Manual Search"}</Text>
          </Pressable>
          <Pressable
            onPress={openViewer}
            disabled={!query.trim()}
            accessibilityRole="button"
            accessibilityLabel="View GitHub Page"
            style={[styles.viewBtn, !query.trim() && { opacity: 0.5 }]}
          >
            <Ionicons name="logo-github" size={18} color={Colors.accent} />
            <Text style={styles.viewText}>View GitHub Page</Text>
          </Pressable>
          <Text style={[styles.sub, { marginTop: 6 }]}>Type to search the local catalog instantly. GitHub is queried after you pause (3+ characters) or tap Manual Search, using one request per page; results are cached for 30 minutes.</Text>
        </View>
        <AutoAddToggle value={autoAdd} onChange={setAutoAdd} count={autoAddedCount} />
        <AutoPageToggle value={autoPage} onChange={setAutoPage} max={autoPageMax} onMax={setAutoPageMax} delay={autoDelay} onDelay={setAutoDelay} needsAutoAdd={!autoAdd} />
        <View style={styles.targetWrap}>
          <Text style={styles.targetTitle}>Target Category</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.targetRow} keyboardShouldPersistTaps="handled">
            <Pressable onPress={() => setTargetCategory(null)} accessibilityRole="button" accessibilityState={{ selected: targetCategory === null }} style={[styles.tChip, targetCategory === null && styles.tChipOn]}>
              <Text style={[styles.tChipText, targetCategory === null && { color: "#fff" }]}>Auto-detect</Text>
            </Pressable>
            {targetChoices.map((c) => (
              <TargetChip key={c} name={c} selected={targetCategory === c} onSelect={selectTarget} />
            ))}
            <Pressable onPress={() => setNewCatOpen(true)} accessibilityRole="button" accessibilityLabel="New Category" style={[styles.tChip, styles.tChipNew]}>
              <Text style={[styles.tChipText, { color: Colors.accent }]}>+ New Category</Text>
            </Pressable>
          </ScrollView>
          <Text style={styles.sub}>{targetCategory ? `New cards from searches go to “${targetCategory}”.` : "Each card's category is detected automatically."}</Text>
        </View>
        {linkError ? <Text style={[styles.sub, { marginHorizontal: SCREEN_PAD, color: Colors.danger }]} selectable>{linkError}</Text> : null}

        {status ? (
          <View style={styles.status}>
            {busy ? <ActivityIndicator size="small" color={Colors.accent} /> : <Ionicons name="checkmark-circle" size={16} color={Colors.green} />}
            <Text style={styles.statusText} selectable>{status}</Text>
          </View>
        ) : null}
        {crawl ? (
          <Pressable onPress={() => stopCrawl("Auto-advance stopped by you.")} accessibilityRole="button" accessibilityLabel="Stop automation" style={styles.stopBtn}>
            <Ionicons name="stop-circle" size={18} color="#fff" />
            <Text style={styles.manualText}>Stop Automation</Text>
          </Pressable>
        ) : null}
        {!activeQ ? (
          <View style={styles.sugg}>
            <View style={styles.suggHead}>
              <Text style={styles.suggTitle}>Suggested Searches</Text>
              <Pressable onPress={() => setIoOpen(true)} accessibilityRole="button" accessibilityLabel="Import or export suggested searches" style={styles.ioBtn}>
                <Ionicons name="swap-vertical" size={15} color={Colors.accent} />
                <Text style={styles.chipText}>Import / Export</Text>
              </Pressable>
            </View>
            <View style={styles.chips}>
              {DEFAULT_SUGGESTED_SEARCHES.map((x) => (
                <Pressable key={x} onPress={() => pickSuggestion(x)} accessibilityRole="button" style={styles.chip}>
                  <Ionicons name="trending-up" size={14} color={Colors.accent} />
                  <Text style={styles.chipText}>{x}</Text>
                </Pressable>
              ))}
              {customSuggested.map((x) => (
                <View key={x} style={styles.chip}>
                  <Pressable onPress={() => pickSuggestion(x)} accessibilityRole="button" accessibilityLabel={`Search ${x}`} style={styles.chipMain}>
                    <Ionicons name="person-circle-outline" size={15} color={Colors.accent} />
                    <Text style={styles.chipText}>{x}</Text>
                  </Pressable>
                  <Pressable onPress={() => removeSuggestedSearch(x)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove suggestion ${x}`} style={styles.chipRemove}>
                    <Ionicons name="close" size={15} color={Colors.sub} />
                  </Pressable>
                </View>
              ))}
              <Pressable onPress={() => setSuggestOpen(true)} accessibilityRole="button" accessibilityLabel="Add suggested search" style={[styles.chip, styles.chipAdd]}>
                <Ionicons name="add" size={16} color={Colors.accent} />
                <Text style={styles.chipText}>Add</Text>
              </Pressable>
            </View>
            {customSuggested.length > 0 ? (
              <Pressable onPress={resetSuggestedSearches} accessibilityRole="button" style={styles.resetBtn}>
                <Text style={styles.chipText}>Reset to Defaults</Text>
              </Pressable>
            ) : null}
            <Text style={styles.sub}>Searches also scan GitHub in the background, page by page, and add every repository with a release in one of your configured file types.</Text>
          </View>
        ) : results.length === 0 ? (
          busy ? (
            <View style={styles.sugg}><Text style={styles.sub}>Looking through GitHub for “{activeQ}”…</Text></View>
          ) : (
            <View style={styles.sugg}>
              <EmptyState icon="search-outline" title="No Results" message={`No repositories with a matching release file matched “${activeQ}”. Try another keyword or a topic such as altstore.`} />
            </View>
          )
        ) : (
          uniqueResults.map((item) => (
            <ResultCard key={item.app.id} item={item} onOpen={openApp} onGet={openSideload} onSource={openSource} />
          ))
        )}
        {manual ? (
          <View style={styles.pager}>
            <View style={styles.pagerRow}>
              <PagerButton label="Previous" icon="chevron-back" disabled={manual.loading || manual.page <= 1} onPress={() => goToPage(manual.page - 1)} />
              <View style={styles.pageNums}>
                {pageNumbers.map((n, i) => n === null ? (
                  <Text key={`gap-${i}`} style={styles.pageNumText}>…</Text>
                ) : (
                  <Pressable
                    key={n}
                    disabled={manual.loading}
                    onPress={() => goToPage(n)}
                    accessibilityRole="button"
                    accessibilityLabel={`Page ${n}`}
                    accessibilityState={{ selected: n === manual.page }}
                    style={[styles.pageNum, n === manual.page && styles.pageNumOn]}
                  >
                    <Text style={[styles.pageNumText, n === manual.page && { color: "#fff" }]}>{n}</Text>
                  </Pressable>
                ))}
              </View>
              <PagerButton label="Next" icon="chevron-forward" trailing disabled={manual.loading || manual.page >= MAX_MANUAL_PAGE} onPress={() => goToPage(manual.page + 1)} />
            </View>
            <Text style={styles.pagerTitle}>Page {manual.page} of {MAX_MANUAL_PAGE}</Text>
            <Pressable
              onPress={() => goToPage(manual.page + 1)}
              disabled={manual.loading || manual.page >= MAX_MANUAL_PAGE}
              accessibilityRole="button"
              accessibilityLabel={`Load Next Page, Page ${manual.page + 1}`}
              style={[styles.manualBtn, (manual.loading || manual.page >= MAX_MANUAL_PAGE) && { opacity: 0.5 }]}
            >
              {manual.loading ? <ActivityIndicator color="#fff" /> : <Ionicons name="arrow-down-circle" size={18} color="#fff" />}
              <Text style={styles.manualText}>{manual.page >= MAX_MANUAL_PAGE ? "No more pages" : `Load Next Page (Page ${manual.page + 1})`}</Text>
            </Pressable>
          </View>
        ) : null}
      </ScrollView>
      <GithubViewer visible={viewerOpen} query={query.trim()} onClose={closeViewer} />
      <NewCategoryModal visible={newCatOpen} onClose={() => setNewCatOpen(false)} onCreated={(name) => { setTargetCategory(name); setNewCatOpen(false); }} />
      <SuggestionsIoModal visible={ioOpen} onClose={() => setIoOpen(false)} />
      <NewSuggestionModal visible={suggestOpen} onClose={() => setSuggestOpen(false)} />
      <GithubTokenSheet visible={tokenOpen} onClose={() => setTokenOpen(false)} />
    </>
  );
}

interface ManualState {
  term: string;
  page: number;
  loading: boolean;
  pages: Record<number, ManualPageResult>;
}

/** Windowed page list: 1 … current±1 … last, with null as an ellipsis. */
const pageWindow = (page: number, last: number): (number | null)[] => {
  const set = new Set([1, last, page - 1, page, page + 1]);
  const nums = [...set].filter((n) => n >= 1 && n <= last).sort((a, b) => a - b);
  const out: (number | null)[] = [];
  nums.forEach((n, i) => {
    if (i > 0 && n - nums[i - 1] > 1) out.push(null);
    out.push(n);
  });
  return out;
};

function PagerButton({ label, icon, disabled, onPress, trailing }: { label: string; icon: React.ComponentProps<typeof Ionicons>["name"]; disabled: boolean; onPress: () => void; trailing?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={`${label} page`} style={[styles.pagerBtn, disabled && { opacity: 0.4 }]}>
      {trailing ? null : <Ionicons name={icon} size={16} color={Colors.accent} />}
      <Text style={styles.pagerBtnText}>{label}</Text>
      {trailing ? <Ionicons name={icon} size={16} color={Colors.accent} /> : null}
    </Pressable>
  );
}

const ResultCard = memo(function ResultCard({ item: { app, release }, onOpen, onGet, onSource }: { item: AppWithRelease; onOpen: (id: string) => void; onGet: (id: string) => void; onSource: (repo: string) => void }) {
  const open = useCallback(() => onOpen(app.id), [onOpen, app.id]);
  const get = useCallback(() => onGet(app.id), [onGet, app.id]);
  const source = useCallback(() => onSource(app.repo), [onSource, app.repo]);
  const confirmRemove = useRemoveApp();
  const published = useMemo(() => (release ? formatDate(release.publishedAt) : ""), [release]);
  return (
      <View style={styles.card}>
        <View style={styles.cardTop}>
          <Pressable style={styles.cardPress} accessibilityRole="button" accessibilityLabel={`Open ${app.displayName}`} onPress={open}>
            <AppIcon app={app} size={60} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.name} numberOfLines={1}>{app.displayName}</Text>
              <Text style={styles.sub} numberOfLines={1}>{app.repo}</Text>
              <CategoryBadge category={app.category} />
            </View>
          </Pressable>
          <View style={{ alignItems: "center", gap: 6 }}>
            <GetButton onPress={get} a11y={`Get ${app.displayName}`} />
            <RemoveButton name={app.displayName} onPress={() => confirmRemove(app.id, app.displayName)} />
          </View>
        </View>
        <Pressable onPress={source} accessibilityRole="link" accessibilityLabel={`Open ${app.displayName} source on GitHub`} style={styles.srcBtn}>
          <Ionicons name="logo-github" size={16} color={Colors.accent} />
          <Text style={styles.srcText}>Source</Text>
        </Pressable>
        {release ? (
          <View style={styles.info}>
            <View style={styles.fileRow}>
              <FileTypeBadge type={releaseFileType(release)} />
              <Text style={styles.file} numberOfLines={1} selectable>{release.ipaName}</Text>
            </View>
            <View style={styles.facts}>
              <Fact icon="document-outline" text={release.fileSizeFormatted} />
              <Fact icon="pricetag-outline" text={release.versionTag} />
              <Fact icon="calendar-outline" text={published} />
              <Fact icon="download-outline" text={`${formatCount(release.downloadCount)} downloads`} />
              <Fact icon="star" text={formatCount(app.stars)} color={Colors.star} />
            </View>
          </View>
        ) : null}
      </View>
  );
});

const TargetChip = memo(function TargetChip({ name, selected, onSelect }: { name: string; selected: boolean; onSelect: (c: string) => void }) {
  const press = useCallback(() => onSelect(name), [onSelect, name]);
  return (
    <Pressable onPress={press} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.tChip, selected && styles.tChipOn]}>
      <Text style={[styles.tChipText, selected && styles.tChipTextOn]}>{name}</Text>
    </Pressable>
  );
});

function Fact({ icon, text, color }: { icon: React.ComponentProps<typeof Ionicons>["name"]; text: string; color?: string }) {
  return (
    <View style={styles.fact}>
      <Ionicons name={icon} size={13} color={color ?? Colors.sub} />
      <Text style={styles.factText}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tChipTextOn: { color: "#fff" },
  root: { flex: 1, backgroundColor: Colors.bg },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: SCREEN_PAD, paddingHorizontal: 12, minHeight: 44, borderRadius: 12, backgroundColor: Colors.input },
  input: { flex: 1, fontFamily: Fonts.regular, fontSize: 17, color: Colors.text, minHeight: 44 },
  sugg: { paddingHorizontal: SCREEN_PAD, gap: 10 },
  stableOn: { backgroundColor: "#0FA37F" },
  starChip: { flexDirection: "row", alignItems: "center", gap: 4 },
  starChipOn: { backgroundColor: "rgba(255,159,10,0.2)", borderColor: "#FF9F0A", borderWidth: 1 },
  starTextOn: { color: "#B26A00" },
  filterRow: { gap: 8, paddingHorizontal: SCREEN_PAD, paddingBottom: 4, paddingRight: SCREEN_PAD + 16, alignItems: "center" },
  fileRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  suggHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  ioBtn: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 44, paddingHorizontal: 4 },
  suggTitle: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 14, borderRadius: Radius.pill, backgroundColor: Colors.card },
  chipMain: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36 },
  chipRemove: { minWidth: 28, minHeight: 36, alignItems: "center", justifyContent: "center", marginRight: -8 },
  chipAdd: { borderWidth: 1, borderColor: Colors.accent, borderStyle: "dashed" },
  resetBtn: { alignSelf: "flex-start", minHeight: 44, justifyContent: "center" },
  chipText: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.accent },
  card: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 14, gap: 12 },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  cardPress: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0 },
  name: { fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub },
  pillWrap: { paddingRight: SCREEN_PAD },
  quota: { marginHorizontal: SCREEN_PAD, fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub },
  pad: { paddingHorizontal: SCREEN_PAD },
  manualBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, borderRadius: 12, backgroundColor: Colors.accent },
  pager: { marginHorizontal: SCREEN_PAD, gap: 10 },
  pagerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  pagerBtn: { flexDirection: "row", alignItems: "center", gap: 2, minHeight: 44, paddingHorizontal: 6 },
  pagerBtnText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.accent },
  pageNums: { flexDirection: "row", alignItems: "center", gap: 2 },
  pageNum: { minWidth: 36, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 10, paddingHorizontal: 4 },
  pageNumOn: { backgroundColor: Colors.accent },
  pageNumText: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  pagerTitle: { textAlign: "center", fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub },
  tokenRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44, marginBottom: 6 },
  tokenDot: { width: 10, height: 10, borderRadius: 5 },
  tokenText: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  tokenLink: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.accent },
  viewBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, marginTop: 8, borderRadius: 12, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.accent },
  viewText: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.accent },
  manualText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
  status: { marginHorizontal: SCREEN_PAD, flexDirection: "row", alignItems: "center", gap: 8 },
  stopBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, borderRadius: 14, backgroundColor: Colors.danger, marginHorizontal: SCREEN_PAD },
  statusText: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  catPill: { alignSelf: "flex-start", marginTop: 4, maxWidth: "100%", paddingHorizontal: 10, paddingVertical: 3, borderRadius: Radius.pill, backgroundColor: Colors.get },
  catText: { fontFamily: Fonts.semiBold, fontSize: 12, color: Colors.accent },
  info: { gap: 6 },
  file: { flex: 1, minWidth: 0, fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.text },
  facts: { flexDirection: "row", flexWrap: "wrap", columnGap: 12, rowGap: 4 },
  fact: { flexDirection: "row", alignItems: "center", gap: 4 },
  factText: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
  targetWrap: { marginHorizontal: SCREEN_PAD, gap: 8 },
  targetTitle: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  targetRow: { gap: 8, paddingRight: 8 },
  typeManage: { paddingHorizontal: SCREEN_PAD, gap: 8 },
  typeManageLabel: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub },
  typeManageChips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  typeTag: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  typeTagText: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  typeAddRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  typeInput: { flex: 1, minWidth: 0, minHeight: 44, borderRadius: Radius.pill, backgroundColor: Colors.card, paddingHorizontal: 16, color: Colors.text, fontFamily: Fonts.regular, fontSize: 15 },
  typeAddBtn: { minHeight: 44, minWidth: 64, paddingHorizontal: 16, borderRadius: Radius.pill, backgroundColor: Colors.accent, alignItems: "center", justifyContent: "center" },
  typeAddText: { fontFamily: Fonts.bold, fontSize: 15, color: "#fff" },
  typeError: { fontFamily: Fonts.regular, fontSize: 13, color: "#FF453A" },
  tChip: { minHeight: 36, paddingHorizontal: 14, borderRadius: Radius.pill, backgroundColor: Colors.card, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  tChipOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  tChipNew: { borderColor: Colors.accent, borderStyle: "dashed" },
  tChipText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.text },
  srcBtn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, justifyContent: "center" },
  srcText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.accent },
  ghRow: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: Colors.card, borderRadius: Radius.card, padding: 12 },
});
