import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as Sharing from "expo-sharing";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { Swipeable } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSideload } from "@/components/sideload-sheet";
import { FileTypeBadge } from "@/components/file-type-badge";
import { releaseFileType } from "@/lib/file-types";
import { AppIcon, EmptyState, GetButton, ScreenTitle, SectionHeader } from "@/components/ui";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { cleanMarkdown, formatDate, timeAgo } from "@/lib/format";
import { addLog, clearLog, ensureLogFile, LOG_FILE_NAME, type LogLevel, useActivityLog } from "@/lib/activity-log";
import { runUpdateSearch } from "@/lib/update-search";
import type { IndexedApp, IpaRelease, TrackedApp } from "@/store/types";
import { latestRelease, useAppStore } from "@/store/useAppStore";

let autoChecked = false;

const LOG_TIME = (at: number): string => {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
};

const LOG_COLOR: Record<LogLevel, string> = {
  info: Colors.sub,
  ok: Colors.green,
  warn: Colors.star,
  error: Colors.danger,
};

interface SwipeRowProps {
  id: string;
  renderRight: () => React.ReactNode;
  onUntrack: (id: string) => void;
  children: React.ReactNode;
}

/** Swipe-to-untrack on devices; the web preview's mouse events break the native responder, so it gets a plain row with an Untrack button. */
function SwipeRow({ id, renderRight, onUntrack, children }: SwipeRowProps) {
  if (Platform.OS === "web") {
    return (
      <View>
        {children}
        <Pressable onPress={() => onUntrack(id)} accessibilityRole="button" accessibilityLabel="Untrack" style={{ alignSelf: "flex-end", minHeight: 44, justifyContent: "center", paddingHorizontal: SCREEN_PAD }}>
          <Text style={{ fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.sub }}>Untrack</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <Swipeable renderRightActions={renderRight} overshootRight={false}>
      {children}
    </Swipeable>
  );
}

interface Entry { t: TrackedApp; app: IndexedApp; release?: IpaRelease }

interface UpdateRowProps { e: Entry; isPending: boolean; last: boolean; onOpen: (id: string) => void; onUpdate: (id: string) => void; onUntrack: (id: string) => void }

const UpdateRow = memo(function UpdateRow({ e, isPending, last, onOpen, onUpdate, onUntrack }: UpdateRowProps) {
  const id = e.app.id;
  const renderRight = useCallback(() => (
    <Pressable onPress={() => onUntrack(id)} accessibilityRole="button" accessibilityLabel="Untrack" style={styles.swipe}>
      <Ionicons name="trash" size={20} color="#fff" />
      <Text style={styles.swipeText}>Untrack</Text>
    </Pressable>
  ), [id, onUntrack]);
  const open = useCallback(() => onOpen(id), [onOpen, id]);
  const act = useCallback(() => (isPending ? onUpdate(id) : onOpen(id)), [isPending, onUpdate, onOpen, id]);
  return (
    <SwipeRow id={id} renderRight={renderRight} onUntrack={onUntrack}>
      <View style={[styles.row, !last && styles.div]}>
        <Pressable style={styles.press} accessibilityRole="button" accessibilityLabel={`Open ${String(e.app.displayName || e.app.name || "App")}`} onPress={open}>
          <AppIcon app={e.app} size={60} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{String(e.app.displayName || e.app.name || "App")}</Text>
            {e.release ? <View style={{ marginVertical: 3 }}><FileTypeBadge type={releaseFileType(e.release)} /></View> : null}
            {isPending ? (
              <>
                <Text style={styles.ver} numberOfLines={1}>{String(e.t.currentVersion || "—")} → {String(e.t.latestVersion || "—")}</Text>
                {e.release ? <Text style={styles.sub} numberOfLines={1}>{String(e.release.fileSizeFormatted || "Unknown size")} · {formatDate(String(e.release.publishedAt || ""))}</Text> : null}
                {e.release?.body ? <Text style={styles.sub} numberOfLines={2}>{cleanMarkdown(e.release.body)}</Text> : null}
              </>
            ) : (
              <Text style={styles.sub} numberOfLines={1}>{String(e.t.currentVersion || "—")}{e.t.lastCheckedAt ? ` · Scanned · Checked ${timeAgo(String(e.t.lastCheckedAt))}` : " · Not checked yet"}</Text>
            )}
          </View>
        </Pressable>
        <GetButton label={isPending ? "UPDATE" : e.release ? "OPEN" : "GET"} onPress={act} a11y={`${isPending ? "Update" : "Open"} ${e.app.displayName}`} />
      </View>
    </SwipeRow>
  );
});

export default function UpdatesScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const openSideload = useSideload();
  const tracked = useAppStore((s) => s.tracked);
  const apps = useAppStore((s) => s.apps);
  const releases = useAppStore((s) => s.releases);
  const checking = useAppStore((s) => s.checkingUpdates);
  const runCheck = useAppStore((s) => s.checkUpdates);
  const [notice, setNotice] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(40);
  const progress = useAppStore((s) => s.checkProgress);
  const untrack = useAppStore((s) => s.untrack);
  const applyUpdate = useAppStore((s) => s.applyUpdate);
  const logEntries = useActivityLog((s) => s.entries);
  const shownLog = logEntries.slice(0, 60);

  const entries = useMemo<Entry[]>(
    () => {
      const seen = new Set<string>();
      const trackedList = Array.isArray(tracked) ? tracked : [];
      const appList = Array.isArray(apps) ? apps : [];
      const releaseList = Array.isArray(releases) ? releases : [];
      const appById = new Map(appList.filter((a) => a && typeof a.id === "string").map((a) => [a.id, a]));
      return trackedList.flatMap((t) => {
        if (!t || typeof t !== "object" || typeof t.appId !== "string" || seen.has(t.appId)) return [];
        seen.add(t.appId);
        const app = appById.get(t.appId);
        return app ? [{ t, app, release: latestRelease(releaseList, t.appId) }] : [];
      });
    },
    [tracked, apps, releases],
  );
  const newestFirst = useCallback((a: Entry, b: Entry) => {
    const ta = Date.parse(a.release?.publishedAt ?? "") || 0;
    const tb = Date.parse(b.release?.publishedAt ?? "") || 0;
    return tb - ta;
  }, []);
  const pending = useMemo(() => entries.filter((e) => e.t.hasUpdate).sort(newestFirst), [entries, newestFirst]);
  const current = useMemo(() => entries.filter((e) => !e.t.hasUpdate).sort(newestFirst), [entries, newestFirst]);
  const pendingShown = pending.slice(0, visibleLimit);
  const currentShown = current.slice(0, visibleLimit);
  const hiddenRows = Math.max(0, pending.length - pendingShown.length) + Math.max(0, current.length - currentShown.length);

  const shareLog = useCallback(async () => {
    try {
      const uri = ensureLogFile();
      if (!uri) {
        setNotice(`Log file is not ready. Open Files > On My iPhone > GitStore > ${LOG_FILE_NAME}.`);
        return;
      }
      if (!(await Sharing.isAvailableAsync())) {
        setNotice(`Log file: Files > On My iPhone > GitStore > ${LOG_FILE_NAME}`);
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: "text/plain", UTI: "public.plain-text", dialogTitle: "Share GitStore log" });
    } catch (e) {
      addLog("error", `Could not share log file: ${e instanceof Error ? e.message : "unknown error"}`);
      setNotice(`Could not share the log file. Open Files > On My iPhone > GitStore > ${LOG_FILE_NAME}.`);
    }
  }, []);

  const check = useCallback(async () => {
    setNotice(null);
    try {
      const result = await runUpdateSearch();
      setNotice(result.notice);
    } catch (e) {
      console.error("Update scan failed", e);
      addLog("error", `Update scan failed: ${e instanceof Error ? e.message : "unknown error"}`);
      setNotice("Update search failed. Check the log file for details.");
    }
  }, []);

  // Auto-scan only apps never scanned; already-scanned apps never hit GitHub again within 24h.
  useEffect(() => {
    if (autoChecked) return;
    autoChecked = true;
    const unscanned = useAppStore.getState().tracked.some((t) => !t.lastCheckedAt);
    if (unscanned) void runCheck().catch((e) => console.error("Auto scan failed", e));
  }, [runCheck]);

  const go = useCallback((id: string) => router.push({ pathname: "/app/[id]", params: { id } }), [router]);

  const update = useCallback(
    (id: string) => {
      openSideload(id);
      applyUpdate(id);
    },
    [openSideload, applyUpdate],
  );

  return (
    <ScrollView
      style={styles.root}
      refreshControl={<RefreshControl refreshing={checking} onRefresh={check} tintColor={Colors.accent} />}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 100 }}>
      <ScreenTitle
        title="Updates"
        right={
          <Pressable onPress={check} disabled={checking} accessibilityRole="button" accessibilityLabel="Check for Updates" style={styles.check} hitSlop={6}>
            {checking ? <ActivityIndicator size="small" color={Colors.accent} /> : <Ionicons name="refresh" size={16} color={Colors.accent} />}
            <Text style={styles.checkText}>{checking ? "Scanning" : "Scan All for Updates"}</Text>
          </Pressable>
        }
      />
      {checking ? (
        <View style={styles.progress}>
          <Text style={styles.progressText} selectable>Scanning {Math.min(progress.done + 1, progress.total)} of {progress.total} tracked apps for updates…</Text>
          <View style={styles.bar}><View style={[styles.fill, { width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }]} /></View>
        </View>
      ) : null}
      {notice ? <Text style={styles.notice} accessibilityLiveRegion="polite">{notice}</Text> : null}
      {entries.length === 0 ? (
        <EmptyState icon="bookmark-outline" title="No tracked apps" message="Tap the bookmark on any app's page to track its GitHub releases here." />
      ) : (
        <>
          <SectionHeader title="Updates Available" />
          {pending.length === 0 ? (
            <Text style={styles.none}>Everything is up to date.</Text>
          ) : (
            <View style={styles.card}>{pendingShown.map((e, i) => <UpdateRow key={e.app.id} e={e} isPending last={i === pendingShown.length - 1} onOpen={go} onUpdate={update} onUntrack={untrack} />)}</View>
          )}
          {current.length > 0 ? (
            <>
              <SectionHeader title="Up to Date / Installed" />
              <View style={styles.card}>{currentShown.map((e, i) => <UpdateRow key={e.app.id} e={e} isPending={false} last={i === currentShown.length - 1} onOpen={go} onUpdate={update} onUntrack={untrack} />)}</View>
            </>
          ) : null}
          {hiddenRows > 0 ? (
            <Pressable onPress={() => setVisibleLimit((n) => n + 40)} accessibilityRole="button" accessibilityLabel="Show more tracked apps" style={styles.more} hitSlop={6}>
              <Text style={styles.moreText}>Show more ({hiddenRows} more)</Text>
            </Pressable>
          ) : null}
        </>
      )}
      <SectionHeader
        title="Activity Log"
        right={
          <View style={styles.logActions}>
            <Pressable onPress={() => void shareLog()} accessibilityRole="button" accessibilityLabel="Share log file" style={styles.logClear} hitSlop={6}>
              <Text style={styles.logClearText}>Share</Text>
            </Pressable>
            <Pressable onPress={clearLog} disabled={logEntries.length === 0} accessibilityRole="button" accessibilityLabel="Clear activity log" style={[styles.logClear, logEntries.length === 0 && { opacity: 0.4 }]} hitSlop={6}>
              <Text style={styles.logClearText}>Clear</Text>
            </Pressable>
          </View>
        }
      />
      <Text style={styles.logPath} selectable>Log file: Files › On My iPhone › GitStore › {LOG_FILE_NAME}</Text>
      {shownLog.length === 0 ? (
        <Text style={styles.none}>No activity yet. Update checks write each step here.</Text>
      ) : (
        <View style={styles.card}>
          {shownLog.map((e, i) => (
            <View key={e.id} style={[styles.logRow, i < shownLog.length - 1 && styles.div]}>
              <Text style={styles.logTime}>{LOG_TIME(e.at)}</Text>
              <Text style={[styles.logText, { color: LOG_COLOR[e.level] }]} selectable>{e.text}</Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  check: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.card, marginBottom: 6 },
  checkText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.accent },
  card: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 10, padding: 12, backgroundColor: Colors.card },
  div: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  press: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0 },
  name: { fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text },
  ver: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.accent },
  sub: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
  progress: { marginHorizontal: SCREEN_PAD, marginBottom: 12, gap: 6 },
  progressText: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub, fontVariant: ["tabular-nums"] },
  bar: { height: 4, borderRadius: 2, backgroundColor: Colors.border, overflow: "hidden" },
  fill: { height: 4, backgroundColor: Colors.accent },
  notice: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub, paddingHorizontal: SCREEN_PAD, marginBottom: 12 },
  none: { fontFamily: Fonts.regular, fontSize: 15, color: Colors.sub, paddingHorizontal: SCREEN_PAD },
  swipe: { width: 88, backgroundColor: Colors.danger, alignItems: "center", justifyContent: "center", gap: 2 },
  swipeText: { fontFamily: Fonts.semiBold, fontSize: 12, color: "#fff" },
  logActions: { flexDirection: "row", alignItems: "center", gap: 4 },
  logClear: { minHeight: 32, justifyContent: "center", paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.card },
  logClearText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.accent },
  logPath: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub, marginHorizontal: SCREEN_PAD, marginBottom: 8 },
  more: { alignSelf: "center", minHeight: 40, justifyContent: "center", paddingHorizontal: 16, marginTop: 8 },
  moreText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.accent },
  logRow: { flexDirection: "row", alignItems: "flex-start", gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  logTime: { fontFamily: Fonts.medium, fontSize: 11, lineHeight: 16, color: Colors.tertiary, fontVariant: ["tabular-nums"] },
  logText: { flex: 1, fontFamily: Fonts.regular, fontSize: 12, lineHeight: 16 },
});
