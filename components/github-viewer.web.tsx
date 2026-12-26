import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Colors } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { fetchSearchPageRepos } from "@/lib/github-html";
import { MAX_SEARCH_PAGES } from "@/lib/search-limits";
import { fallbackRepos, fallbackScanItems } from "@/lib/fallback-catalog";
import { isRateLimitError, repoToId, scanRepositoryAuto } from "@/lib/github";
import { filterValidItems } from "@/lib/ipa-validation";
import { activeToken, historyEntryFor, useAppStore } from "@/store/useAppStore";
import { autoAddForQuery, useViewerAutoAdd } from "@/lib/viewer-autoadd";
import { buildGithubSearchUrl, type GithubViewerProps } from "./github-viewer-shared";

/** Web preview browser: pages through GitHub search results and auto-adds IPAs (the live site can't be framed). */
export function GithubViewer({ visible, query, onClose }: GithubViewerProps) {
  const insets = useSafeAreaInsets();
  const url = useMemo(() => buildGithubSearchUrl(query), [query]);
  const { added, scanned, skipped, alreadySkipped, message, offerLinks, markAdded } = useViewerAutoAdd({ active: visible, query });
  const [page, setPage] = useState(1);
  const [repos, setRepos] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const addedSet = useMemo(() => new Set(added), [added]);

  const openExternal = useCallback(async () => {
    setOpening(true);
    try {
      await Linking.openURL(url);
    } catch (e) {
      console.warn("Open GitHub failed", e);
    }
    try {
      const ids = await autoAddForQuery(query);
      if (ids.length > 0) markAdded(ids);
    } catch (e) {
      console.warn("Background auto-add failed", e);
    } finally {
      setOpening(false);
    }
  }, [url, query, markAdded]);

  const catalogRepos = useMemo(() => fallbackRepos(query, page), [query, page]);
  const lastLoaded = useRef<string>("");

  const load = useCallback(
    async (p: number) => {
      setPage(p);
      setRepos([]);
      setLoading(true);
      try {
        const res = await fetchSearchPageRepos(query, p);
        if (res.error) {
          setRepos([]);
          return;
        }
        setRepos(res.repos);
        offerLinks(res.repos);
      } catch (e) {
        console.warn("Viewer page load failed", e instanceof Error ? e.message : "error");
        setRepos([]);
      } finally {
        setLoading(false);
      }
    },
    [query, offerLinks],
  );

  useEffect(() => {
    if (!visible || !query) return;
    const timer = setTimeout(() => void load(1), 0);
    return () => clearTimeout(timer);
  }, [visible, query, load]);

  // Auto-add the catalog repos shown on the current page.
  useEffect(() => {
    if (!visible || !query) return;
    const key = `${query}|${page}`;
    if (lastLoaded.current === key) return;
    lastLoaded.current = key;
    try {
      const items = fallbackScanItems(query, page);
      useAppStore.getState().addAll(items);
      markAdded(items.map((i) => i.app.id));
    } catch (e) {
      console.warn("Catalog auto-add failed", e);
    }
  }, [visible, query, page, markAdded]);

  const addCard = useCallback(
    async (repo: string) => {
      if (useAppStore.getState().shouldSkipRepoScan(repo)) {
        setNotice(`${repo} was already scanned — skipped to avoid rate limits.`);
        return;
      }
      try {
        const item = await scanRepositoryAuto(repo, activeToken(useAppStore.getState()) || undefined, query);
        useAppStore.getState().recordScannedLink(historyEntryFor(item));
        const { valid } = filterValidItems([item]);
        if (valid.length === 0) {
          setNotice(`Skipped ${repo}: no matching release file with a known file size.`);
          return;
        }
        useAppStore.getState().addAll(valid);
        markAdded([item.app.id]);
        setNotice(null);
      } catch (e) {
        console.warn("Add card failed", e);
        if (!isRateLimitError(e)) useAppStore.getState().recordScannedLink({ url: `https://github.com/${repo}`, normalizedRepo: repo.toLowerCase(), status: "error" });
        setNotice(`Could not check ${repo}. Try again.`);
      }
    },
    [query, markAdded],
  );

  useEffect(() => {
    if (!visible) lastLoaded.current = "";
  }, [visible]);

  const canNext = page < MAX_SEARCH_PAGES;
  const numbers = [...new Set([1, page - 1, page, page + 1, MAX_SEARCH_PAGES])].filter((n) => n >= 1 && n <= MAX_SEARCH_PAGES).sort((a, b) => a - b);
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => onClose(added)}>
      <View style={[styles.root, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 8 }]}>
        <View style={styles.head}>
          <Text style={styles.title} numberOfLines={1}>GitHub: “{query}”</Text>
          <Pressable onPress={() => onClose(added)} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
            <Text style={styles.link}>Done</Text>
          </Pressable>
        </View>
        <View style={styles.badge}>
          <View style={styles.dot} />
          <Text style={styles.text}>Auto-Add Active · {added.length} file{added.length === 1 ? "" : "s"} added · {scanned} repos checked{skipped > 0 ? ` · ${skipped} skipped (no matching file / unknown size)` : ""}{alreadySkipped > 0 ? ` · ${alreadySkipped} already scanned & skipped` : ""}</Text>
        </View>
        {message ? <Text style={styles.warn} selectable>{message}</Text> : null}
        {notice ? <Text style={styles.warn} selectable>{notice}</Text> : null}
        <View style={styles.pager}>
          <Pressable onPress={() => void load(page - 1)} disabled={loading || page <= 1} accessibilityRole="button" accessibilityLabel="Previous page" style={[styles.pg, (loading || page <= 1) && { opacity: 0.4 }]}>
            <Text style={styles.link}>Prev</Text>
          </Pressable>
          {numbers.map((n) => (
            <Pressable key={n} onPress={() => void load(n)} disabled={loading} accessibilityRole="button" accessibilityLabel={`Page ${n}`} style={[styles.pg, n === page && styles.pgOn]}>
              <Text style={[styles.pgText, n === page && { color: "#fff" }]}>{n}</Text>
            </Pressable>
          ))}
          <Pressable onPress={() => void load(page + 1)} disabled={loading || !canNext} accessibilityRole="button" accessibilityLabel="Next page" style={[styles.pg, (loading || !canNext) && { opacity: 0.4 }]}>
            <Text style={styles.link}>Next</Text>
          </Pressable>
        </View>
        <ScrollView style={styles.list} contentContainerStyle={{ gap: 6, padding: 12 }}>
          {loading ? <ActivityIndicator color={Colors.accent} /> : null}
          {catalogRepos.filter((r, i, all) => all.findIndex((y) => y.repo.toLowerCase() === r.repo.toLowerCase()) === i).map((r) => (
            <View key={r.repo} style={styles.catCard}>
              <Ionicons name="logo-github" size={18} color={Colors.sub} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.repo} numberOfLines={1}>{r.name} · {r.repo}</Text>
                <Text style={styles.warn} numberOfLines={2}>{r.description}</Text>
                <Text style={styles.warn}>{r.release} · {r.sizeLabel} · {r.stars.toLocaleString()} stars</Text>
              </View>
              <AddState repo={r.repo} done={addedSet.has(repoToId(r.repo))} onAdd={() => void addCard(r.repo)} />
            </View>
          ))}
          {!loading && catalogRepos.length === 0 && repos.length === 0 ? <Text style={styles.warn}>No matching files found for “{query}”. Try another keyword.</Text> : null}
          {repos.filter((r, i, all) => all.findIndex((y) => y.toLowerCase() === r.toLowerCase()) === i).filter((r) => !catalogRepos.some((c) => c.repo.toLowerCase() === r.toLowerCase())).map((r) => (
            <View key={r} style={styles.row}>
              <Ionicons name="logo-github" size={16} color={Colors.sub} />
              <Text style={styles.repo} numberOfLines={1}>{r}</Text>
              <AddState repo={r} done={addedSet.has(repoToId(r))} onAdd={() => void addCard(r)} />
            </View>
          ))}
        </ScrollView>
        <Pressable onPress={() => void openExternal()} disabled={opening} accessibilityRole="button" style={[styles.btn, opening && { opacity: 0.7 }]}>
          {opening ? <ActivityIndicator color="#fff" /> : <Ionicons name="open-outline" size={18} color="#fff" />}
          <Text style={styles.btnText}>{opening ? "Auto-adding cards…" : "Open GitHub in new tab"}</Text>
        </Pressable>
        <Pressable onPress={() => onClose(added)} accessibilityRole="button" style={styles.btn}>
          <Ionicons name="albums" size={18} color="#fff" />
          <Text style={styles.btnText}>View Catalog Cards</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

function AddState({ done, repo, onAdd }: { done: boolean; repo: string; onAdd: () => void }) {
  const inCatalog = useAppStore((st) => st.apps.some((a) => a.repo.toLowerCase() === repo.toLowerCase()));
  const scanned = useAppStore((st) => st.shouldSkipRepoScan(repo));
  if (!done && scanned) {
    return (
      <View style={styles.added} accessibilityLabel="Already scanned">
        <Ionicons name="checkmark-done" size={16} color={Colors.sub} />
        <Text style={styles.skipText}>{inCatalog ? "Already in Catalog" : "Already Scanned"}</Text>
      </View>
    );
  }
  return done ? (
    <View style={styles.added} accessibilityLabel="Added">
      <Ionicons name="checkmark-circle" size={16} color={Colors.green} />
      <Text style={styles.addedText}>Added ✓</Text>
    </View>
  ) : (
    <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add card" style={styles.addBtn}>
      <Text style={styles.addBtnText}>+ Add Card</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  added: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44 },
  addedText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.green },
  skipText: { fontFamily: Fonts.semiBold, fontSize: 12, color: Colors.sub },
  addBtn: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  addBtnText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.accent },
  root: { flex: 1, backgroundColor: Colors.bg, paddingHorizontal: 16, gap: 10 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  done: { minHeight: 44, justifyContent: "center" },
  link: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.accent },
  badge: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.green },
  text: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  warn: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
  pager: { flexDirection: "row", gap: 6, alignItems: "center" },
  pg: { minWidth: 40, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 10, paddingHorizontal: 8 },
  pgOn: { backgroundColor: Colors.accent },
  pgText: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  list: { flex: 1, backgroundColor: Colors.card, borderRadius: 12 },
  catCard: { flexDirection: "row", alignItems: "flex-start", gap: 10, paddingVertical: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 36 },
  repo: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  btn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, borderRadius: 12, backgroundColor: Colors.accent },
  btnText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
});
