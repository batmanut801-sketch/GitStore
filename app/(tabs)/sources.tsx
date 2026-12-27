import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { EmptyState, ErrorBanner, GetButton, ScreenTitle, SectionHeader } from "@/components/ui";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { formatCount, timeAgo } from "@/lib/format";
import { searchSourceRepositories, type SourceSearchResult } from "@/lib/sources";
import { useSourceStore } from "@/store/useSourceStore";
import { activeToken, useAppStore } from "@/store/useAppStore";
import type { Source } from "@/store/types";

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default function SourcesScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const sources = useSourceStore((st) => st.sources);
  const [input, setInput] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<SourceSearchResult[] | null>(null);
  const [addingRepo, setAddingRepo] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const onAdd = useCallback(async () => {
    const value = input.trim();
    if (!value) {
      setAddError("Enter a repo.json link or a GitHub repository like owner/repo.");
      return;
    }
    setAdding(true);
    setAddError(null);
    setNotice(null);
    try {
      const source = await useSourceStore.getState().addSource(value);
      setInput("");
      setNotice(`Added ${source.name} with ${plural(source.apps.length, "app", "apps")}.`);
    } catch (e) {
      setAddError(e instanceof Error ? e.message : "Could not add this source.");
    } finally {
      setAdding(false);
    }
  }, [input]);

  const onRefresh = useCallback(async (id: string) => {
    setRefreshingId(id);
    setRefreshError(null);
    setNotice(null);
    try {
      const source = await useSourceStore.getState().refreshSource(id);
      setNotice(`Refreshed ${source.name}: ${plural(source.apps.length, "app", "apps")}.`);
    } catch (e) {
      setRefreshError(e instanceof Error ? e.message : "Could not refresh this source.");
    } finally {
      setRefreshingId(null);
    }
  }, []);

  const onRemove = useCallback((source: Source) => {
    const run = () => {
      useSourceStore.getState().removeSource(source.id);
      setNotice(`Removed ${source.name}.`);
    };
    const message = `${source.name} and its ${plural(source.apps.length, "app", "apps")} will be removed from GitStore.`;
    if (Platform.OS === "web") {
      if (typeof window !== "undefined" && window.confirm(message)) run();
      return;
    }
    Alert.alert(`Remove ${source.name}?`, message, [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: run },
    ]);
  }, []);

  const runSearch = useCallback(async () => {
    setSearching(true);
    setSearchError(null);
    try {
      const token = activeToken(useAppStore.getState()) || undefined;
      setResults(await searchSourceRepositories(query, token));
    } catch (e) {
      setResults([]);
      setSearchError(e instanceof Error ? e.message : "Could not search GitHub.");
    } finally {
      setSearching(false);
    }
  }, [query]);

  const onAddResult = useCallback(async (repo: SourceSearchResult) => {
    setAddingRepo(repo.fullName);
    setRowErrors((prev) => {
      const next = { ...prev };
      delete next[repo.fullName];
      return next;
    });
    setNotice(null);
    try {
      const source = await useSourceStore.getState().addSource(repo.fullName);
      setNotice(`Added ${source.name} with ${plural(source.apps.length, "app", "apps")}.`);
    } catch (e) {
      setRowErrors((prev) => ({ ...prev, [repo.fullName]: e instanceof Error ? e.message : "Could not add this repository." }));
    } finally {
      setAddingRepo(null);
    }
  }, []);

  const isAdded = (fullName: string) => sources.some((s) => s.repo.toLowerCase() === fullName.toLowerCase());
  const scrollStyle = { paddingTop: insets.top + 16, paddingBottom: insets.bottom + 100 };

  return (
    <ScrollView style={styles.root} contentContainerStyle={scrollStyle} keyboardShouldPersistTaps="handled">
      <ScreenTitle title="Sources" kicker="Repo.json app sources" />

      <SectionHeader title="Add by Hand" />
      <View style={styles.card}>
        <TextInput
          testID="add-source-input"
          value={input}
          onChangeText={setInput}
          onSubmitEditing={() => void onAdd()}
          placeholder="repo.json URL or owner/repo"
          placeholderTextColor={Colors.sub}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          accessibilityLabel="Source repo.json URL or GitHub repository"
          style={styles.input}
        />
        <Text style={styles.hint}>Paste a direct repo.json link (raw.githubusercontent.com or any .json link), or type owner/repo or a github.com URL.</Text>
        <View style={styles.actionRow}>
          {adding ? <ActivityIndicator color={Colors.accent} /> : null}
          <GetButton label={adding ? "Adding…" : "Add Source"} onPress={() => void onAdd()} disabled={adding} a11y="Add source" />
        </View>
      </View>
      {addError ? <View style={styles.bannerWrap}><ErrorBanner message={addError} /></View> : null}
      {notice ? <Text style={styles.notice} testID="sources-notice">{notice}</Text> : null}

      <SectionHeader title={`My Sources · ${sources.length}`} />
      {sources.length === 0 ? (
        <EmptyState
          icon="albums-outline"
          title="No sources yet"
          message="Add a repo.json link or GitHub repository above, or find a source on GitHub below."
        />
      ) : (
        <View style={styles.list}>
          {sources.map((source, i) => {
            const refreshing = refreshingId === source.id;
            return (
              <View key={source.id} style={[styles.sourceRow, i < sources.length - 1 && styles.divider]}>
                <Pressable
                  testID={`source-card-${source.id}`}
                  onPress={() => router.push({ pathname: "/source/[id]", params: { id: source.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${source.name}`}
                  style={styles.sourcePress}
                >
                  <View style={styles.sourceIcon}>
                    <Ionicons name="albums" size={22} color={Colors.accent} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.sourceName} numberOfLines={1}>{source.name}</Text>
                    <Text style={styles.sourceSub} numberOfLines={1}>{source.repo || source.owner}</Text>
                    <Text style={styles.sourceSub} numberOfLines={1}>
                      {plural(source.apps.length, "app", "apps")} · Updated {timeAgo(source.lastRefreshedAt)}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={Colors.sub} />
                </Pressable>
                <View style={styles.sourceActions}>
                  <Pressable
                    testID={`source-refresh-${source.id}`}
                    onPress={() => void onRefresh(source.id)}
                    disabled={refreshing}
                    accessibilityRole="button"
                    accessibilityLabel={`Refresh ${source.name}`}
                    style={[styles.pillBtn, refreshing && { opacity: 0.5 }]}
                  >
                    {refreshing ? <ActivityIndicator size="small" color={Colors.accent} /> : <Ionicons name="refresh" size={15} color={Colors.accent} />}
                    <Text style={styles.pillText}>{refreshing ? "Refreshing…" : "Refresh"}</Text>
                  </Pressable>
                  <Pressable
                    testID={`source-remove-${source.id}`}
                    onPress={() => onRemove(source)}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${source.name}`}
                    style={styles.pillBtn}
                  >
                    <Ionicons name="trash-outline" size={15} color={Colors.danger} />
                    <Text style={[styles.pillText, { color: Colors.danger }]}>Remove</Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </View>
      )}
      {refreshError ? <View style={styles.bannerWrap}><ErrorBanner message={refreshError} /></View> : null}

      <SectionHeader title="Find on GitHub" />
      <View style={styles.searchBar}>
        <Ionicons name="search" size={18} color={Colors.sub} />
        <TextInput
          testID="source-search-input"
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={() => void runSearch()}
          placeholder="Search AltStore / SideStore sources"
          placeholderTextColor={Colors.sub}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search GitHub for source repositories"
          style={styles.input}
        />
        {query ? (
          <Pressable onPress={() => setQuery("")} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear source search">
            <Ionicons name="close-circle" size={18} color={Colors.sub} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.searchAction}>
        <GetButton label={searching ? "Searching…" : "Search GitHub"} onPress={() => void runSearch()} disabled={searching} a11y="Search GitHub for sources" />
        {searching ? <ActivityIndicator color={Colors.accent} /> : null}
      </View>
      {searchError ? <View style={styles.bannerWrap}><ErrorBanner message={searchError} onRetry={() => void runSearch()} /></View> : null}

      {results !== null && !searching ? (
        results.length === 0 ? (
          <Text style={styles.hint}>No source repositories found. Try another word, or add a repo by hand above.</Text>
        ) : (
          <View style={styles.list}>
            {results.map((repo, i) => {
              const added = isAdded(repo.fullName);
              const busy = addingRepo === repo.fullName;
              return (
                <View key={repo.fullName} testID={`source-result-${repo.fullName}`} style={[styles.resultRow, i < results.length - 1 && styles.divider]}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.sourceName} numberOfLines={1}>{repo.fullName}</Text>
                    {repo.description ? <Text style={styles.sourceSub} numberOfLines={2}>{repo.description}</Text> : null}
                    <View style={styles.starsRow}>
                      <Ionicons name="star" size={13} color={Colors.star} />
                      <Text style={styles.sourceSub}>{formatCount(repo.stars)}</Text>
                    </View>
                    {rowErrors[repo.fullName] ? <Text style={styles.rowError}>{rowErrors[repo.fullName]}</Text> : null}
                  </View>
                  <View style={styles.resultAction}>
                    {busy ? <ActivityIndicator color={Colors.accent} /> : null}
                    <GetButton
                      label={busy ? "Adding…" : added ? "Added" : "Add"}
                      onPress={() => void onAddResult(repo)}
                      disabled={added || busy || addingRepo !== null}
                      a11y={`Add ${repo.fullName} as a source`}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  card: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 14, gap: 8, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  input: { flex: 1, minHeight: 44, fontFamily: Fonts.regular, fontSize: 16, color: Colors.text },
  hint: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub, paddingHorizontal: 2 },
  actionRow: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10 },
  bannerWrap: { marginTop: 10 },
  notice: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.green, paddingHorizontal: SCREEN_PAD, paddingTop: 8 },
  list: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, paddingHorizontal: 14, borderCurve: "continuous", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  sourceRow: { paddingVertical: 12, gap: 10 },
  sourcePress: { flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0 },
  sourceIcon: { width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.get, alignItems: "center", justifyContent: "center" },
  sourceName: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
  sourceSub: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 18, color: Colors.sub },
  sourceActions: { flexDirection: "row", gap: 8, paddingLeft: 56 },
  pillBtn: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34, paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.get, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  pillText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.accent },
  searchBar: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: SCREEN_PAD, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: Colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  searchAction: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: SCREEN_PAD, paddingTop: 10, paddingBottom: 10 },
  resultRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12 },
  resultAction: { alignItems: "center", gap: 4 },
  starsRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  rowError: { fontFamily: Fonts.medium, fontSize: 12, color: Colors.danger, paddingTop: 4 },
});
