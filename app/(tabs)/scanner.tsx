import { DownloaderSettings, DownloadsList } from "@/components/downloader-panel";
import { FileTypeManager } from "@/components/file-type-manager";
import { FileTypeBadge } from "@/components/file-type-badge";
import { releaseFileType } from "@/lib/file-types";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ScanHistorySection } from "@/components/scan-history";
import { TopicsIoModal } from "@/components/topics-io-modal";
import { NewTopicModal } from "@/components/new-topic-modal";
import { ScanDepthCard } from "@/components/scan-depth-card";
import { HtmlImportModal } from "@/components/html-import-modal";
import { GithubLoginSheet } from "@/components/github-login-sheet";
import { GithubTokenSheet, TokenPill, TokenProblemBanner } from "@/components/github-token-sheet";
import { useSideload } from "@/components/sideload-sheet";
import { AppIcon, GetButton, AutoAddToggle, CategoryBadge, Card, EmptyState, ErrorBanner, ScreenTitle, SectionHeader } from "@/components/ui";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { formatCount, formatNumber, timeAgo } from "@/lib/format";
import { folderLocationLabel } from "@/lib/app-folder";
import { ALL_BACKUP_PARTS, type BackupParts, exportFullBackup, importFullBackup } from "@/lib/full-backup";
import { useSourceStore } from "@/store/useSourceStore";
import { exportCatalogBackup, importCatalogBackup } from "@/lib/catalog-backup";
import { exportCatalogToHtml } from "@/lib/html-export-import";
import { logGithubError, normalizeGitHubRepoUrl, parseRepoInput } from "@/lib/github";
import type { IndexedApp, IpaRelease } from "@/store/types";
import { DEFAULT_TOPICS, countUnknownSizeCards, getAllTopics, useAppStore } from "@/store/useAppStore";

const DiscoveredCard = memo(function DiscoveredCard({ r, app, onOpen, onGet, onSource, onToggle }: { r: IpaRelease; app: IndexedApp; onOpen: (id: string) => void; onGet: (id: string) => void; onSource: (repo: string) => void; onToggle: (id: string) => void }) {
  const open = useCallback(() => onOpen(app.id), [onOpen, app.id]);
  const get = useCallback(() => onGet(app.id), [onGet, app.id]);
  const source = useCallback(() => onSource(app.repo), [onSource, app.repo]);
  const toggle = useCallback(() => onToggle(app.id), [onToggle, app.id]);
  return (
    <View style={styles.dCard}>
      <View style={styles.dTop}>
        <Pressable style={styles.feedPress} accessibilityRole="button" accessibilityLabel={`Open ${app.displayName}`} onPress={open}>
          <AppIcon app={app} size={56} />
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={styles.feedName} numberOfLines={1}>{app.displayName}</Text>
            <Text style={styles.feedSub} numberOfLines={1}>{app.repo}</Text>
            <CategoryBadge category={app.category} />
          </View>
        </Pressable>
        <GetButton onPress={get} a11y={`Get ${app.displayName}`} />
      </View>
      <FileTypeBadge type={releaseFileType(r)} />
      <Text style={styles.feedName} numberOfLines={1} selectable>{r.ipaName}</Text>
      <Text style={styles.feedSub}>{r.fileSizeFormatted} · {r.versionTag} · ★ {formatCount(app.stars)}</Text>
      <Pressable onPress={source} accessibilityRole="link" accessibilityLabel={`Open ${app.displayName} source on GitHub`} style={styles.srcBtn}>
        <Ionicons name="logo-github" size={16} color={Colors.accent} />
        <Text style={styles.smallText}>Source</Text>
      </Pressable>
      <View style={styles.toggle}>
        <Text style={styles.feedSub}>In catalog</Text>
        <Switch value={app.inCatalog} onValueChange={toggle} accessibilityLabel={`Add ${app.displayName} to catalog`} />
      </View>
    </View>
  );
});

export default function ScannerScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const openSideload = useSideload();
  const apps = useAppStore((s) => s.apps);
  const releases = useAppStore((s) => s.releases);
  const discovered = useAppStore((s) => s.discovered);
  const scanner = useAppStore((s) => s.scanner);
  const scanError = useAppStore((s) => s.scanError);
  const scanRepo = useAppStore((s) => s.scanRepo);
  const deepScan = useAppStore((s) => s.deepScan);
  const toggleCatalog = useAppStore((s) => s.toggleCatalog);
  const autoAdd = useAppStore((s) => s.autoAdd);
  const setAutoAdd = useAppStore((s) => s.setAutoAdd);
  const autoAddedCount = useAppStore((s) => s.autoAddedCount);
  const autoRemoveDuplicates = useAppStore((s) => s.autoRemoveDuplicates);
  const setAutoRemoveDuplicates = useAppStore((s) => s.setAutoRemoveDuplicates);
  const removeDuplicates = useAppStore((s) => s.removeDuplicates);
  const skippedCount = useAppStore((s) => s.skippedCount);
  const removeUnknownSizeCards = useAppStore((s) => s.removeUnknownSizeCards);
  const scanAndRemoveDeadLinks = useAppStore((s) => s.scanAndRemoveDeadLinks);
  const [linkProgress, setLinkProgress] = useState<{ checked: number; total: number; dead: number } | null>(null);
  const linkScanning = linkProgress !== null;
  const unknownSizeCount = useMemo(() => countUnknownSizeCards(apps, releases), [apps, releases]);
  const [dupMsg, setDupMsg] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [inputError, setInputError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [topicOpen, setTopicOpen] = useState(false);
  const [topicsIoOpen, setTopicsIoOpen] = useState(false);
  const customTopics = useAppStore((s) => s.customTopics);
  const scanTopic = useAppStore((s) => s.scanTopic);
  const removeCustomTopic = useAppStore((s) => s.removeCustomTopic);
  const resetTopics = useAppStore((s) => s.resetTopics);
  const allTopics = useMemo(() => getAllTopics(customTopics), [customTopics]);
  const [scanningTopic, setScanningTopic] = useState<string | null>(null);

  const onScanTopic = useCallback(async (topic: string) => {
    setStatus(null);
    setScanningTopic(topic);
    try {
      const before = useAppStore.getState().skippedCount;
      const n = await scanTopic(topic);
      const skipped = useAppStore.getState().skippedCount - before;
      const seen = useAppStore.getState().historySkipped;
      setStatus(`topic:${topic} scanned: ${n} repositor${n === 1 ? "y" : "ies"} with matching release files${autoAdd ? " · auto-added to catalog" : ""}${skipped > 0 ? ` · ${skipped} skipped (no matching file or unknown size)` : ""}${seen > 0 ? ` · ${seen} already scanned & skipped` : ""}.`);
    } catch (e) {
      logGithubError("Topic scan error", e);
    } finally {
      setScanningTopic(null);
    }
  }, [scanTopic, autoAdd]);
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const onExport = useCallback(async () => {
    setExporting(true);
    setExportMsg(null);
    const res = await exportCatalogToHtml();
    setExportMsg(
      res.success
        ? { ok: true, text: `Exported ${res.count} IPA card${res.count === 1 ? "" : "s"} to ${res.filename}` }
        : { ok: false, text: res.error ?? "Export failed." },
    );
    setExporting(false);
  }, []);

  const [backupBusy, setBackupBusy] = useState<"export" | "import" | null>(null);
  const [backupMsg, setBackupMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const backupCount = useMemo(() => apps.filter((a) => a.inCatalog).length, [apps]);
  const onBackupExport = useCallback(async () => {
    setBackupBusy("export");
    setBackupMsg(null);
    const res = await exportCatalogBackup();
    setBackupMsg({ ok: res.ok, text: res.message });
    setBackupBusy(null);
  }, []);
  const [parts, setParts] = useState<BackupParts>(ALL_BACKUP_PARTS);
  const scanHistoryCount = useAppStore((st) => st.scanHistory.length);
  const archivedCount = useAppStore((st) => st.removedAppIds.length);
  const sourceCount = useSourceStore((st) => st.sources.length);
  const onFullExport = useCallback(async () => {
    setBackupBusy("export");
    setBackupMsg(null);
    const res = await exportFullBackup(parts);
    setBackupMsg({ ok: res.ok, text: res.message });
    setBackupBusy(null);
  }, [parts]);
  const onFullImport = useCallback(async () => {
    setBackupBusy("import");
    setBackupMsg(null);
    const res = await importFullBackup(parts);
    if (res) setBackupMsg({ ok: res.ok, text: res.message });
    setBackupBusy(null);
  }, [parts]);
  const onBackupImport = useCallback(async () => {
    setBackupBusy("import");
    setBackupMsg(null);
    const res = await importCatalogBackup();
    if (res) setBackupMsg({ ok: res.ok, text: res.message });
    setBackupBusy(null);
  }, []);

  const indexed = useMemo(() => apps.filter((a) => a.inCatalog && releases.some((r) => r.appId === a.id)).length, [apps, releases]);
  const monitored = useMemo(() => new Set([...apps.map((a) => a.repo), ...scanner.scannedRepos]).size, [apps, scanner.scannedRepos]);
  const feedRows = useMemo(() => {
    const byRelease = new Map(releases.map((r) => [r.id, r]));
    const byApp = new Map(apps.map((a) => [a.id, a]));
    const rows: { r: IpaRelease; app: IndexedApp }[] = [];
    for (const id of discovered) {
      const r = byRelease.get(id);
      const app = r ? byApp.get(r.appId) : undefined;
      if (r && app) rows.push({ r, app });
    }
    return rows;
  }, [discovered, releases, apps]);
  const openApp = useCallback((id: string) => router.push({ pathname: "/app/[id]", params: { id } }), [router]);

  const onRemoveDuplicates = useCallback(() => {
    try {
      const n = removeDuplicates();
      setDupMsg(n > 0 ? `Cleaned index: removed ${n} duplicate or invalid card${n === 1 ? "" : "s"} (no matching file or unknown size)` : "Scan index is clean: no duplicates or entries without a valid release file");
    } catch (e) {
      console.warn("Remove duplicates failed", e);
      setDupMsg("Could not remove duplicates. Try again.");
    }
  }, [removeDuplicates]);

  const onRemoveUnknownSizes = useCallback(() => {
    try {
      const { removedCount, remainingCount } = removeUnknownSizeCards();
      if (removedCount > 0) {
        Alert.alert("Index Cleaned", `Removed ${removedCount} card${removedCount === 1 ? "" : "s"} with unknown or missing file sizes. ${remainingCount} verified card${remainingCount === 1 ? "" : "s"} remain.`);
      } else {
        Alert.alert("Index Verified", `All ${remainingCount} card${remainingCount === 1 ? "" : "s"} in your catalog already have confirmed release file file sizes.`);
      }
    } catch (e) {
      console.warn("Remove unknown sizes failed", e);
      Alert.alert("Could not clean index", "Something went wrong while removing cards. Try again.");
    }
  }, [removeUnknownSizeCards]);

  const onScanDeadLinks = useCallback(async () => {
    setLinkProgress({ checked: 0, total: useAppStore.getState().apps.length, dead: 0 });
    try {
      const { removedCount, remainingCount } = await scanAndRemoveDeadLinks((checked, total, dead) => setLinkProgress({ checked, total, dead }));
      Alert.alert(
        "Dead Links Scan Complete",
        removedCount > 0
          ? `Found and removed ${removedCount} dead link card${removedCount === 1 ? "" : "s"} (404 / deleted). ${remainingCount} verified card${remainingCount === 1 ? "" : "s"} remain in catalog.`
          : "All catalog links are alive and verified! No dead cards found.",
      );
    } catch (e) {
      console.warn("Dead link scan failed", e);
      Alert.alert("Dead link scan failed", "Something went wrong while checking links. Try again.");
    } finally {
      setLinkProgress(null);
    }
  }, [scanAndRemoveDeadLinks]);

  const openSource = useCallback(async (repo: string) => {
    try {
      await Linking.openURL(`https://github.com/${repo}`);
    } catch (e) {
      console.warn("Open source failed", e);
      setStatus(`Could not open github.com/${repo}.`);
    }
  }, []);

  const onPaste = useCallback(async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (text) {
        setInput(text.trim());
        setInputError(null);
      } else setInputError("The clipboard is empty.");
    } catch (e) {
      console.warn("Paste failed", e);
      setInputError("Could not read the clipboard. Type the repository instead.");
    }
  }, []);

  const [skipNote, setSkipNote] = useState<{ repo: string; text: string } | null>(null);

  const runScan = useCallback(async (repo: string) => {
    setInputError(null);
    setStatus(null);
    setSkipNote(null);
    try {
      const item = await scanRepo(repo);
      setStatus(`${autoAdd ? "Auto-added to catalog: " : "Indexed "}${item.app.displayName} · ${item.releases.length} release${item.releases.length === 1 ? "" : "s"}.`);
      setInput("");
    } catch (e) {
      logGithubError("Scan error", e);
    }
  }, [scanRepo, autoAdd]);

  const onScan = useCallback(async () => {
    const repo = parseRepoInput(input);
    if (!repo) {
      setInputError("Enter owner/repo or a github.com link.");
      return;
    }
    const prior = useAppStore.getState().isLinkAlreadyScanned(normalizeGitHubRepoUrl(input));
    if (!prior && useAppStore.getState().shouldSkipRepoScan(repo)) {
      setStatus(null);
      setSkipNote({ repo, text: "Already scanned · Skipped to avoid rate limits." });
      return;
    }
    if (prior) {
      setStatus(null);
      const label = prior.status === "ipa_found" ? "IPA Found" : prior.status === "no_ipa" ? "No IPA" : prior.status === "unknown_size" ? "Unknown Size" : prior.status === "rate_limited" ? "Rate Limited" : "Error";
      setSkipNote({ repo, text: `Already scanned ${timeAgo(prior.scannedAt)} · Status: ${label}. Skipped to avoid rate limits.` });
      return;
    }
    await runScan(repo);
  }, [input, runScan]);

  const onRescanFromHistory = useCallback((repo: string) => {
    setInput(repo);
    void runScan(repo);
  }, [runScan]);

  const onDeep = useCallback(async () => {
    setStatus(null);
    try {
      const before = useAppStore.getState().skippedCount;
      const n = await deepScan();
      const skipped = useAppStore.getState().skippedCount - before;
      const seen = useAppStore.getState().historySkipped;
      setStatus(`Deep scan complete: ${n} repositor${n === 1 ? "y" : "ies"} with matching release files${autoAdd ? " · auto-added to catalog" : ""}${skipped > 0 ? ` · ${skipped} skipped (no matching file or unknown size)` : ""}${seen > 0 ? ` · ${seen} already scanned & skipped` : ""}.`);
    } catch (e) {
      logGithubError("Deep scan error", e);
    }
  }, [deepScan, autoAdd]);

  return (
    <ScrollView style={styles.root} contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 100, gap: 12 }} keyboardShouldPersistTaps="handled">
      <ScreenTitle title="Scanner & Indexer" right={<View style={styles.pillWrap}><TokenPill onPress={() => setShowToken(true)} /></View>} />
      <TokenProblemBanner onConfigure={() => setShowToken(true)} onSignIn={() => setShowLogin(true)} />
      <AutoAddToggle value={autoAdd} onChange={setAutoAdd} count={autoAddedCount} />
      <Card>
        <View style={styles.stats}>
          <View style={styles.stat}>
            <Text style={styles.statNum}>{formatNumber(indexed)}</Text>
            <Text style={styles.statLabel}>Files Indexed</Text>
          </View>
          <View style={styles.statDiv} />
          <View style={styles.stat}>
            <Text style={styles.statNum}>{formatNumber(monitored)}</Text>
            <Text style={styles.statLabel}>Repos Monitored</Text>
          </View>
        </View>
        <Text style={styles.sync}>{scanner.isScanning ? "Scanning GitHub…" : `Last sync: ${timeAgo(scanner.lastScanAt)}`}</Text>
        {skippedCount > 0 ? <Text style={styles.feedSub} selectable>Skipped {formatNumber(skippedCount)} repo{skippedCount === 1 ? "" : "s"} without a matching release file or known file size</Text> : null}
        <Pressable onPress={onDeep} disabled={scanner.isScanning} accessibilityRole="button" style={[styles.primary, scanner.isScanning && { opacity: 0.6 }]}>
          {scanner.isScanning ? <ActivityIndicator color="#fff" /> : <Ionicons name="scan" size={18} color="#fff" />}
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>{scanner.isScanning ? "Scanning…" : "Deep Scan GitHub"}</Text>
        </Pressable>
      </Card>

      <ScanDepthCard />
      <FileTypeManager />
      <Card>
        <SectionHeader title="Downloads" />
        <DownloaderSettings />
        <DownloadsList />
      </Card>

      <Card>
        <Text style={styles.boxTitle}>Index Management</Text>
        <View style={styles.stats}>
          <View style={styles.stat}>
            <Text style={styles.statNumSm}>{formatNumber(apps.length)}</Text>
            <Text style={styles.statLabel}>Unique Apps</Text>
          </View>
          <View style={styles.statDiv} />
          <View style={styles.stat}>
            <Text style={styles.statNumSm}>{formatNumber(monitored)}</Text>
            <Text style={styles.statLabel}>Repos Monitored</Text>
          </View>
        </View>
        <View style={[styles.toggle, { marginTop: 12 }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.feedName}>Auto-Deduplicate on Scan</Text>
            <Text style={styles.feedSub}>Scans and auto-add skip duplicate repositories</Text>
          </View>
          <Switch value={autoRemoveDuplicates} onValueChange={setAutoRemoveDuplicates} accessibilityLabel="Auto-Deduplicate on Scan" />
        </View>
        <Pressable onPress={onRemoveDuplicates} disabled={linkScanning} accessibilityRole="button" style={[styles.primary, { marginTop: 12 }]}>
          <Ionicons name="copy-outline" size={18} color="#fff" />
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Remove Duplicates & Clean Index</Text>
        </Pressable>
        {dupMsg ? <Text style={styles.okText} selectable>{dupMsg}</Text> : null}
        <View style={[styles.sizeBadge, unknownSizeCount > 0 ? styles.sizeBadgeWarn : styles.sizeBadgeOk]}>
          <Ionicons name={unknownSizeCount > 0 ? "warning" : "checkmark-circle"} size={16} color={unknownSizeCount > 0 ? Colors.star : Colors.green} />
          <Text style={[styles.sizeBadgeText, { color: unknownSizeCount > 0 ? Colors.star : Colors.green }]} selectable>
            {unknownSizeCount > 0 ? `${formatNumber(unknownSizeCount)} card${unknownSizeCount === 1 ? "" : "s"} with unknown size` : "All sizes verified"}
          </Text>
        </View>
        <Pressable onPress={onRemoveUnknownSizes} disabled={linkScanning} accessibilityRole="button" accessibilityLabel="Scan Index and Remove Unknown Sizes" style={[styles.primary, unknownSizeCount > 0 && styles.warnBtn, { marginTop: 10 }]}>
          <Ionicons name="trash-outline" size={18} color="#fff" />
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Scan Index & Remove Unknown Sizes</Text>
        </Pressable>
        <Pressable onPress={onScanDeadLinks} disabled={linkScanning} accessibilityRole="button" accessibilityLabel="Scan and Remove Dead Links" style={[styles.primary, styles.linkBtn, linkScanning && { opacity: 0.6 }, { marginTop: 10 }]}>
          {linkScanning ? <ActivityIndicator color="#fff" /> : <Ionicons name="unlink-outline" size={18} color="#fff" />}
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Scan & Remove Dead Links</Text>
        </Pressable>
        {linkProgress ? (
          <View style={styles.progressWrap}>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${linkProgress.total > 0 ? Math.round((linkProgress.checked / linkProgress.total) * 100) : 0}%` }]} />
            </View>
            <Text style={styles.feedSub} selectable>Checking links: {linkProgress.checked} / {linkProgress.total} ({linkProgress.dead} dead found)...</Text>
          </View>
        ) : null}
      </Card>

      <Card>
        <Text style={styles.boxTitle}>HTML Catalog & Web Import</Text>
        <Pressable onPress={onExport} disabled={exporting} accessibilityRole="button" style={[styles.primary, exporting && { opacity: 0.6 }]}>
          {exporting ? <ActivityIndicator color="#fff" /> : <Ionicons name="download-outline" size={18} color="#fff" />}
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Export Cards to HTML</Text>
        </Pressable>
        <Text style={[styles.feedSub, { marginTop: 4 }]}>Save standalone HTML catalog to view in any browser or backup</Text>
        <Pressable onPress={() => setImportOpen(true)} accessibilityRole="button" style={[styles.primary, { marginTop: 12 }]}>
          <Ionicons name="cloud-upload-outline" size={18} color="#fff" />
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Import HTML & Scan GitHub Links</Text>
        </Pressable>
        <Text style={[styles.feedSub, { marginTop: 4 }]}>Import saved browser pages, bookmarks, or HTML files to scan for IPAs</Text>
        {exportMsg ? <Text style={exportMsg.ok ? styles.okText : { fontFamily: Fonts.medium, fontSize: 14, color: Colors.danger }} selectable>{exportMsg.text}</Text> : null}
      </Card>
      <Card>
        <Text style={styles.boxTitle}>Catalog Backup (JSON)</Text>
        <Pressable onPress={onBackupExport} disabled={backupBusy !== null || backupCount === 0} accessibilityRole="button" style={[styles.primary, (backupBusy !== null || backupCount === 0) && { opacity: 0.6 }]}>
          {backupBusy === "export" ? <ActivityIndicator color="#fff" /> : <Ionicons name="share-outline" size={18} color="#fff" />}
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>{`Export ${backupCount} App${backupCount === 1 ? "" : "s"} (JSON)`}</Text>
        </Pressable>
        <Pressable onPress={onBackupImport} disabled={backupBusy !== null} accessibilityRole="button" style={[styles.primary, { marginTop: 12 }, backupBusy !== null && { opacity: 0.6 }]}>
          {backupBusy === "import" ? <ActivityIndicator color="#fff" /> : <Ionicons name="cloud-upload-outline" size={18} color="#fff" />}
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Import Catalog (JSON)</Text>
        </Pressable>
        <Text style={[styles.feedSub, { marginTop: 4 }]}>Back up your catalog or restore it on another device. Imports merge with existing apps.</Text>
        {backupMsg ? <Text style={backupMsg.ok ? styles.okText : { fontFamily: Fonts.medium, fontSize: 14, color: Colors.danger }} selectable>{backupMsg.text}</Text> : null}
      </Card>
      <Card>
        <Text style={styles.boxTitle}>Backup & Restore (Whole App)</Text>
        <View style={{ gap: 4 }}>
          <View style={styles.partRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.partTitle}>History</Text>
              <Text style={styles.feedSub}>{scanHistoryCount} scanned links already checked</Text>
            </View>
            <Switch testID="backup-part-history" value={parts.history} onValueChange={(v) => setParts((p) => ({ ...p, history: v }))} accessibilityLabel="Include history in backup and restore" />
          </View>
          <View style={styles.partRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.partTitle}>Archived (removed) apps</Text>
              <Text style={styles.feedSub}>{archivedCount} cards kept hidden from the catalog</Text>
            </View>
            <Switch testID="backup-part-archived" value={parts.archived} onValueChange={(v) => setParts((p) => ({ ...p, archived: v }))} accessibilityLabel="Include archived apps in backup and restore" />
          </View>
          <View style={styles.partRow}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.partTitle}>Sources</Text>
              <Text style={styles.feedSub}>{sourceCount} added source{sourceCount === 1 ? "" : "s"} and their apps</Text>
            </View>
            <Switch testID="backup-part-sources" value={parts.sources} onValueChange={(v) => setParts((p) => ({ ...p, sources: v }))} accessibilityLabel="Include sources in backup and restore" />
          </View>
        </View>
        <Pressable testID="full-backup-export" onPress={onFullExport} disabled={backupBusy !== null} accessibilityRole="button" style={[styles.primary, { marginTop: 8 }, backupBusy !== null && { opacity: 0.6 }]}>
          <Ionicons name="share-outline" size={18} color="#fff" />
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Export Full App Backup (.json)</Text>
        </Pressable>
        <Pressable testID="full-backup-import" onPress={onFullImport} disabled={backupBusy !== null} accessibilityRole="button" style={[styles.primary, { marginTop: 12 }, backupBusy !== null && { opacity: 0.6 }]}>
          <Ionicons name="cloud-upload-outline" size={18} color="#fff" />
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Import / Restore Full App Backup (.json)</Text>
        </Pressable>
        <Text style={[styles.feedSub, { marginTop: 4 }]}>Saves your catalog, history, removed (archived) apps, suggested searches, search and scan settings, downloader and Open With choices, and tracked updates. Restoring replaces them. Your GitHub token is not included.{"\n"}Files are saved to: {folderLocationLabel()}</Text>
      </Card>
      <HtmlImportModal visible={importOpen} onClose={() => setImportOpen(false)} />

      {scanError ? <ErrorBanner message={scanError} /> : null}
      {status ? (
        <View style={styles.ok}><Ionicons name="checkmark-circle" size={18} color={Colors.green} /><Text style={styles.okText} selectable>{status}</Text></View>
      ) : null}

      <Card>
        <Text style={styles.boxTitle}>Scan a Repository</Text>
        <View style={styles.inputRow}>
          <TextInput
            value={input}
            onChangeText={(t) => { setInput(t); setInputError(null); }}
            placeholder="owner/repo or github.com link"
            placeholderTextColor={Colors.sub}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={onScan}
            accessibilityLabel="GitHub repository"
            style={styles.input}
          />
          <Pressable onPress={onPaste} accessibilityRole="button" style={styles.small}><Text style={styles.smallText}>Paste</Text></Pressable>
        </View>
        {inputError ? <Text style={styles.err} selectable>{inputError}</Text> : null}
        {skipNote ? (
          <View style={styles.skipBox}>
            <Text style={styles.feedSub} selectable>{skipNote.text}</Text>
            <Pressable onPress={() => void runScan(skipNote.repo)} accessibilityRole="button" style={styles.small}><Text style={styles.smallText}>Scan Again Anyway</Text></Pressable>
          </View>
        ) : null}
        <Pressable onPress={onScan} disabled={scanner.isScanning} accessibilityRole="button" style={[styles.primary, scanner.isScanning && { opacity: 0.6 }]}>
          <Text style={styles.primaryText} numberOfLines={2} adjustsFontSizeToFit minimumFontScale={0.8}>Scan Repo</Text>
        </Pressable>
      </Card>

      <ScanHistorySection onRescan={onRescanFromHistory} />

      <SectionHeader title="Discovered Releases" />
      {feedRows.length === 0 ? (
        <Card><EmptyState icon="radio-outline" title="Nothing discovered yet" message="Scan a repository or run a deep scan to list releases with your selected file types, such as .ipa, .deb or .dylib." /></Card>
      ) : (
        feedRows.map(({ r, app }) => (
          <DiscoveredCard key={r.id} r={r} app={app} onOpen={openApp} onGet={openSideload} onSource={openSource} onToggle={toggleCatalog} />
        ))
      )}

      <SectionHeader
        title="Monitored Topics"
        right={
          <Pressable onPress={() => setTopicsIoOpen(true)} accessibilityRole="button" accessibilityLabel="Import or export monitored topics" testID="topics-io-open" hitSlop={8} style={styles.topicIo}>
            <Ionicons name="swap-vertical-outline" size={16} color={Colors.accent} />
            <Text style={styles.topicText}>Import / Export</Text>
          </Pressable>
        }
      />
      <View style={styles.topics}>
        {allTopics.map((t) => {
          const isCustom = !(DEFAULT_TOPICS as readonly string[]).includes(t);
          return (
            <View key={t} style={styles.topic}>
              <Pressable onPress={() => onScanTopic(t)} disabled={scanner.isScanning} accessibilityRole="button" accessibilityLabel={`Scan topic ${t}`} style={styles.topicMain}>
                {scanningTopic === t ? <ActivityIndicator size="small" color={Colors.accent} /> : <Ionicons name="scan-outline" size={14} color={Colors.accent} />}
                <Text style={styles.topicText}>topic:{t}</Text>
              </Pressable>
              {isCustom ? (
                <Pressable onPress={() => removeCustomTopic(t)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove topic ${t}`} style={styles.topicRemove}>
                  <Ionicons name="close" size={15} color={Colors.sub} />
                </Pressable>
              ) : null}
            </View>
          );
        })}
        <Pressable onPress={() => setTopicOpen(true)} accessibilityRole="button" accessibilityLabel="Add topic" style={[styles.topic, styles.topicAdd, styles.topicMain]}>
          <Ionicons name="add" size={16} color={Colors.accent} />
          <Text style={styles.topicText}>Add Topic</Text>
        </Pressable>
      </View>
      <Text style={[styles.feedSub, { marginHorizontal: SCREEN_PAD }]}>Tap a topic to scan it now. Deep Scan GitHub covers all {allTopics.length} topics.</Text>
      {customTopics.length > 0 ? (
        <Pressable onPress={resetTopics} accessibilityRole="button" style={styles.topicReset}>
          <Text style={styles.topicText}>Reset Topics to Defaults</Text>
        </Pressable>
      ) : null}
      <TopicsIoModal visible={topicsIoOpen} onClose={() => setTopicsIoOpen(false)} />
      <NewTopicModal visible={topicOpen} onClose={() => setTopicOpen(false)} />

      <GithubTokenSheet visible={showToken} onClose={() => setShowToken(false)} onSignIn={() => { setShowToken(false); setShowLogin(true); }} />
      <GithubLoginSheet visible={showLogin} onClose={() => setShowLogin(false)} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  topicIo: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 4 },
  partRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  partTitle: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  root: { flex: 1, backgroundColor: Colors.bg },
  skipBox: { gap: 8, alignItems: "flex-start", marginBottom: 10 },
  stats: { flexDirection: "row", alignItems: "center" },
  stat: { flex: 1, alignItems: "center", gap: 2 },
  statNum: { fontFamily: Fonts.bold, fontSize: 34, color: Colors.text, fontVariant: ["tabular-nums"] },
  statNumSm: { fontFamily: Fonts.bold, fontSize: 26, color: Colors.text, fontVariant: ["tabular-nums"] },
  srcBtn: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  statLabel: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub },
  statDiv: { width: 1, height: 40, backgroundColor: Colors.border },
  sync: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub, textAlign: "center", marginVertical: 12 },
  primary: { minHeight: 46, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: Colors.accent, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", marginTop: 4 },
  primaryText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff", flexShrink: 1, textAlign: "center" },
  sizeBadge: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12, paddingHorizontal: 12, minHeight: 36, borderRadius: 10 },
  sizeBadgeWarn: { backgroundColor: "rgba(255, 159, 10, 0.14)" },
  sizeBadgeOk: { backgroundColor: "rgba(48, 209, 88, 0.12)" },
  sizeBadgeText: { flex: 1, fontFamily: Fonts.semiBold, fontSize: 13 },
  linkBtn: { backgroundColor: "#0A84FF" },
  progressWrap: { marginTop: 10, gap: 6 },
  progressTrack: { height: 6, borderRadius: 3, backgroundColor: "#2C2C30", overflow: "hidden" },
  progressFill: { height: 6, borderRadius: 3, backgroundColor: "#FF9F0A" },
  warnBtn: { backgroundColor: "#FF453A" },
  ok: { flexDirection: "row", gap: 8, alignItems: "center", marginHorizontal: SCREEN_PAD },
  okText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, color: Colors.green },
  boxTitle: { fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text, marginBottom: 10 },
  inputRow: { flexDirection: "row", gap: 8, alignItems: "center" },
  input: { flex: 1, minHeight: 44, backgroundColor: Colors.bg, borderRadius: 10, paddingHorizontal: 12, fontFamily: Fonts.regular, fontSize: 16, color: Colors.text },
  tokenInput: { marginTop: 8, flex: 0 },
  small: { minHeight: 44, paddingHorizontal: 14, justifyContent: "center", borderRadius: 10, backgroundColor: Colors.get },
  smallText: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.accent },
  err: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.danger, marginTop: 6 },
  feedCard: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, paddingHorizontal: 12 },
  feedRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 10 },
  div: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  feedPress: { flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 },
  feedName: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  feedSub: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
  toggle: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  dCard: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 14, gap: 6 },
  dTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  topics: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingHorizontal: SCREEN_PAD },
  topic: { flexDirection: "row", alignItems: "center", backgroundColor: Colors.chip, borderRadius: Radius.pill, borderWidth: 1, borderColor: Colors.border, paddingHorizontal: 12, minHeight: 40 },
  topicMain: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 40 },
  topicRemove: { minWidth: 28, minHeight: 40, alignItems: "center", justifyContent: "center", marginRight: -6 },
  topicAdd: { borderColor: Colors.accent, borderStyle: "dashed" },
  topicReset: { marginHorizontal: SCREEN_PAD, minHeight: 44, justifyContent: "center", alignSelf: "flex-start" },
  topicText: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.accent },
  pillWrap: { paddingRight: SCREEN_PAD },
  tokenToggle: { minHeight: 44, alignItems: "center", justifyContent: "center" },
});
