import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { Alert, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Card, EmptyState } from "@/components/ui";
import { Colors, Radius } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { timeAgo } from "@/lib/format";
import type { ScanHistoryStatus, ScannedLinkEntry } from "@/store/types";
import { useAppStore } from "@/store/useAppStore";

const PAGE = 10;
const SEARCH_THRESHOLD = 8;

const STATUS: Record<ScanHistoryStatus, { label: string; color: string }> = {
  ipa_found: { label: "IPA Found", color: Colors.green },
  no_ipa: { label: "No IPA", color: Colors.star },
  unknown_size: { label: "Unknown Size", color: Colors.star },
  rate_limited: { label: "Rate Limited", color: Colors.sub },
  error: { label: "Error", color: Colors.sub },
};

interface RowProps {
  entry: ScannedLinkEntry;
  inCatalog: boolean;
  onOpen: (e: ScannedLinkEntry) => void;
  onRescan: (e: ScannedLinkEntry) => void;
  onRemove: (e: ScannedLinkEntry) => void;
}

const HistoryRow = memo(function HistoryRow({ entry, inCatalog, onOpen, onRescan, onRemove }: RowProps) {
  const st = STATUS[entry.status];
  const detail = [entry.appName, entry.releaseTag, entry.fileSize].filter(Boolean).join(" · ");
  return (
    <View style={styles.row}>
      <View style={styles.body}>
        <Text style={styles.repo} numberOfLines={1}>{entry.normalizedRepo}</Text>
        <View style={styles.meta}>
          <View style={[styles.badge, { backgroundColor: `${st.color}22` }]}>
            <Text style={[styles.badgeText, { color: st.color }]} numberOfLines={1}>{st.label}</Text>
          </View>
          <Text style={styles.time} numberOfLines={1}>{timeAgo(entry.scannedAt)}</Text>
        </View>
        {detail ? <Text style={styles.time} numberOfLines={1}>{detail}</Text> : null}
      </View>
      <Pressable onPress={() => (inCatalog ? onOpen(entry) : onRescan(entry))} accessibilityRole="button" accessibilityLabel={inCatalog ? `View ${entry.normalizedRepo}` : `Re-scan ${entry.normalizedRepo}`} style={styles.act}>
        <Ionicons name={inCatalog ? "open-outline" : "refresh"} size={18} color={Colors.accent} />
      </Pressable>
      <Pressable onPress={() => onRemove(entry)} accessibilityRole="button" accessibilityLabel={`Remove ${entry.normalizedRepo} from history`} style={styles.act}>
        <Ionicons name="close-circle-outline" size={20} color={Colors.sub} />
      </Pressable>
    </View>
  );
});

/** Called with a repo so the Scanner can force a fresh scan. */
export function ScanHistorySection({ onRescan }: { onRescan: (repo: string) => void }) {
  const router = useRouter();
  const history = useAppStore((s) => s.scanHistory);
  const apps = useAppStore((s) => s.apps);
  const clear = useAppStore((s) => s.clearScanHistory);
  const remove = useAppStore((s) => s.removeScanHistoryItem);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);

  const appByRepo = useMemo(() => new Map(apps.map((a) => [a.repo.toLowerCase(), a.id])), [apps]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? history.filter((e) => e.normalizedRepo.includes(q) || e.appName?.toLowerCase().includes(q)) : history;
  }, [history, query]);

  const onOpen = useCallback((e: ScannedLinkEntry) => {
    const id = appByRepo.get(e.normalizedRepo);
    if (id) router.push({ pathname: "/app/[id]", params: { id } });
  }, [appByRepo, router]);
  const onRescanEntry = useCallback((e: ScannedLinkEntry) => onRescan(e.normalizedRepo), [onRescan]);
  const onRemove = useCallback((e: ScannedLinkEntry) => remove(e.id), [remove]);

  const onClear = useCallback(() => {
    const run = () => clear();
    if (Platform.OS === "web") {
      run();
      return;
    }
    Alert.alert("Clear scan history?", "Cleared links can be scanned again.", [
      { text: "Cancel", style: "cancel" },
      { text: "Clear", style: "destructive", onPress: run },
    ]);
  }, [clear]);

  return (
    <Card>
      <View style={styles.head}>
        <Text style={styles.title}>Scan History · {history.length} link{history.length === 1 ? "" : "s"}</Text>
        {history.length > 0 ? (
          <Pressable onPress={onClear} accessibilityRole="button" accessibilityLabel="Clear History" style={styles.clear}>
            <Text style={styles.clearText}>Clear History</Text>
          </Pressable>
        ) : null}
      </View>
      {history.length === 0 ? (
        <EmptyState icon="time-outline" title="No scanned links yet" message="Repositories and URLs scanned will be indexed here to prevent duplicate queries." />
      ) : (
        <>
          {history.length > SEARCH_THRESHOLD ? (
            <TextInput value={query} onChangeText={(t) => { setQuery(t); setShown(PAGE); }} placeholder="Filter history" placeholderTextColor={Colors.sub} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Filter scan history" style={styles.search} />
          ) : null}
          {filtered.length === 0 ? <Text style={styles.time}>No matching links.</Text> : null}
          {filtered.slice(0, shown).map((e) => (
            <HistoryRow key={e.id} entry={e} inCatalog={appByRepo.has(e.normalizedRepo)} onOpen={onOpen} onRescan={onRescanEntry} onRemove={onRemove} />
          ))}
          {filtered.length > shown ? (
            <Pressable onPress={() => setShown((n) => n + PAGE)} accessibilityRole="button" style={styles.more}>
              <Text style={styles.clearText}>Show more ({filtered.length - shown})</Text>
            </Pressable>
          ) : null}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8 },
  title: { flex: 1, fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text },
  clear: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  clearText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.accent },
  search: { minHeight: 44, borderRadius: Radius.pill, paddingHorizontal: 14, backgroundColor: Colors.bg, color: Colors.text, fontFamily: Fonts.regular, fontSize: 15, marginBottom: 6 },
  row: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border },
  body: { flex: 1, minWidth: 0, gap: 3 },
  repo: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  meta: { flexDirection: "row", alignItems: "center", gap: 8 },
  badge: { flexShrink: 1, maxWidth: "50%", borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  badgeText: { fontFamily: Fonts.semiBold, fontSize: 12 },
  time: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
  act: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  more: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
