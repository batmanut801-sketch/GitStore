import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { ActivityIndicator, Modal } from "react-native";
import { Image } from "expo-image";
import { STORE_LINK_LABEL } from "@/lib/store-links";
import { Linking, Pressable, ScrollView, Share, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { CategorySheet } from "@/components/category-picker";
import { useSideload } from "@/components/sideload-sheet";
import { AppIcon, EmptyState, GetButton, RemoveButton, useRemoveApp } from "@/components/ui";
import { Colors, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { cleanMarkdown, formatCount, formatDate, timeAgo } from "@/lib/format";
import { getBrowseList } from "@/lib/browse";
import { useCatalog } from "@/lib/hooks";
import { FileTypeBadge } from "@/components/file-type-badge";
import { addLog } from "@/lib/activity-log";
import { releaseFileType } from "@/lib/file-types";
import { LANGUAGES, targetLanguageCode, targetLanguageName, translateText } from "@/lib/translate";
import { latestRelease, useAppStore } from "@/store/useAppStore";
import { useSourceStore } from "@/store/useSourceStore";

export default function ProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const openSideload = useSideload();
  const app = useAppStore((s) => s.apps.find((a) => a.id === id));
  const appSourceId = app?.sourceId;
  const source = useSourceStore((s) => (appSourceId ? s.sources.find((x) => x.id === appSourceId) : undefined));
  const releases = useAppStore((s) => s.releases);
  const isTracked = useAppStore((s) => s.tracked.some((t) => t.appId === id));
  const trackedEntry = useAppStore((s) => s.tracked.find((t) => t.appId === id));
  const applyUpdate = useAppStore((s) => s.applyUpdate);
  const toggleTrack = useAppStore((s) => s.toggleTrack);
  const setAppCategory = useAppStore((s) => s.setAppCategory);
  const confirmRemove = useRemoveApp();
  const [catOpen, setCatOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [translated, setTranslated] = useState<string | null>(null);
  const [showTranslated, setShowTranslated] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translateError, setTranslateError] = useState<string | null>(null);
  const lang = useAppStore((s) => s.translateLanguage);
  const setLang = useAppStore((s) => s.setTranslateLanguage);
  const [langOpen, setLangOpen] = useState(false);
  const [notesTr, setNotesTr] = useState<string | null>(null);
  const [showNotesTr, setShowNotesTr] = useState(false);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [failedShots, setFailedShots] = useState<string[]>([]);

  const catalog = useCatalog();
  const back = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/search"));

  const order = useMemo(() => {
    const saved = getBrowseList();
    return saved.includes(id) ? saved : catalog.map((x) => x.app.id);
  }, [id, catalog]);
  const pos = order.indexOf(id);
  const prevId = pos > 0 ? order[pos - 1] : undefined;
  const nextId = pos >= 0 && pos < order.length - 1 ? order[pos + 1] : undefined;
  const goTo = (target?: string) => {
    if (target) router.setParams({ id: target });
  };

  if (!app) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}><Ionicons name="chevron-back" size={26} color={Colors.accent} /></Pressable>
        <EmptyState icon="alert-circle-outline" title="App not found" message="This app isn't in your index." actionLabel="Go Back" onAction={back} />
      </View>
    );
  }

  const release = latestRelease(releases, app.id);
  const isSource = Boolean(app.sourceId);
  const sameCat = useAppStore.getState().apps.filter((a) => a.category === app.category && a.rank <= app.rank).length;
  const hasUpdate = Boolean(trackedEntry?.hasUpdate && release);
  const readme = cleanMarkdown(app.description);
  const long = readme.length > 180;
  const shots = (app.screenshots ?? []).filter((u) => !failedShots.includes(u));

  const notesText = release ? cleanMarkdown(release.body) : "";

  const pickLanguage = (code: string) => {
    setLang(code);
    setLangOpen(false);
    setTranslated(null);
    setShowTranslated(false);
    setTranslateError(null);
    setNotesTr(null);
    setShowNotesTr(false);
    setNotesError(null);
  };

  const errorDetail = (e: unknown): string => (e instanceof Error && e.message ? e.message : "unknown error");

  const translate = async () => {
    if (!readme) return;
    const target = targetLanguageCode(lang);
    const label = app.repo || app.displayName;
    setTranslating(true);
    setTranslateError(null);
    addLog("info", `Translate started: description (${label}) → ${target}.`);
    try {
      const out = await translateText(readme, target);
      if (!out.trim()) throw new Error("The translation came back empty.");
      setTranslated(out);
      setShowTranslated(true);
      addLog("ok", `Translation applied: description (${label}) → ${target}.`);
    } catch (e) {
      const detail = errorDetail(e);
      console.warn("Description translation failed", e);
      setTranslated(null);
      setShowTranslated(false);
      setTranslateError(`Translation failed: ${detail} Showing the original text.`);
      addLog("error", `Translation failed: description (${label}) — ${detail}`);
    } finally {
      setTranslating(false);
    }
  };

  const onTranslatePress = () => {
    if (translated) setShowTranslated((v) => !v);
    else void translate();
  };

  const translateNotes = async () => {
    if (!notesText) return;
    const target = targetLanguageCode(lang);
    const label = app.repo || app.displayName;
    setNotesLoading(true);
    setNotesError(null);
    addLog("info", `Translate started: release notes (${label}) → ${target}.`);
    try {
      const out = await translateText(notesText, target);
      if (!out.trim()) throw new Error("The translation came back empty.");
      setNotesTr(out);
      setShowNotesTr(true);
      addLog("ok", `Translation applied: release notes (${label}) → ${target}.`);
    } catch (e) {
      const detail = errorDetail(e);
      console.warn("Release notes translation failed", e);
      setNotesTr(null);
      setShowNotesTr(false);
      setNotesError(`Translation failed: ${detail} Showing the original text.`);
      addLog("error", `Translation failed: release notes (${label}) — ${detail}`);
    } finally {
      setNotesLoading(false);
    }
  };

  const onNotesPress = () => {
    if (notesTr) setShowNotesTr((v) => !v);
    else void translateNotes();
  };

  const langPicker = (
    <Pressable onPress={() => setLangOpen(true)} testID="translate-language" accessibilityRole="button" accessibilityLabel="Choose translation language" hitSlop={8} style={styles.trBtn}>
      <Ionicons name="globe-outline" size={16} color={Colors.accent} />
      <Text style={styles.more} numberOfLines={1}>{lang ? targetLanguageName(lang) : "Phone language"}</Text>
    </Pressable>
  );

  const openUrl = async (url: string) => {
    try {
      await Linking.openURL(url);
    } catch (e) {
      console.warn("Open link failed", e);
      setMsg(`Could not open ${url}.`);
    }
  };

  const onShare = async () => {
    const link = isSource ? (source?.jsonURL || release?.ipaUrl || `https://github.com/${app.repo}`) : `https://github.com/${app.repo}`;
    try {
      await Share.share({ message: `${app.displayName} — ${link}`, url: link });
    } catch (e) {
      console.warn("Share failed", e);
      try {
        await Clipboard.setStringAsync(link);
        setMsg("Link copied to clipboard.");
      } catch (err) {
        console.warn("Copy failed", err);
        setMsg("Could not share this app.");
      }
    }
  };

  const metrics: { top: string; mid: string; bot: string }[] = isSource
    ? [
        { top: release?.versionTag ?? "—", mid: "", bot: "VERSION" },
        { top: `#${sameCat}`, mid: "", bot: `IN ${app.category.toUpperCase()}` },
        { top: release?.fileSizeFormatted ?? "—", mid: "", bot: "SIZE" },
        { top: app.license || "—", mid: "", bot: "DEVELOPER" },
      ]
    : [
        { top: `${formatCount(app.stars)}`, mid: "★", bot: "GITHUB STARS" },
        { top: `#${sameCat}`, mid: "", bot: `IN ${app.category.toUpperCase()}` },
        { top: "17+", mid: "", bot: "iOS 15.0+" },
        { top: release?.fileSizeFormatted.replace(" MB", "") ?? "—", mid: "MB", bot: "SIZE" },
        { top: app.license, mid: "", bot: "LICENSE" },
      ];

  const info: [string, string][] = isSource
    ? [
        ["Source", source?.name ?? app.repo],
        ["Developer", app.license || "—"],
        ["Size", release?.fileSizeFormatted ?? "—"],
        ["File", release ? `${release.ipaName} (${releaseFileType(release).toUpperCase()})` : "—"],
        ["Category", app.category],
        ["SHA-256", release?.sha256 || "Not published"],
      ]
    : [
        ["Provider", app.repo.split("/")[0]],
        ["Size", release?.fileSizeFormatted ?? "—"],
        ["File", release ? `${release.ipaName} (${releaseFileType(release).toUpperCase()})` : "—"],
        ["Compatibility", "iOS 15.0 or later"],
        ["Category", app.category],
        ["GitHub Repository", app.repo],
        ["SHA-256", release?.sha256 || "Not published"],
      ];

  return (
    <View style={styles.root}>
      <View style={[styles.nav, { paddingTop: insets.top + 4 }]}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={styles.navBtn}>
          <Ionicons name="chevron-back" size={26} color={Colors.accent} />
        </Pressable>
        <View style={styles.navRight}>
          <Pressable onPress={() => goTo(prevId)} disabled={!prevId} accessibilityRole="button" accessibilityLabel="Previous app" hitSlop={4} style={[styles.navBtn, !prevId && styles.dim]}>
            <Ionicons name="chevron-up" size={24} color={Colors.accent} />
          </Pressable>
          <Pressable onPress={() => goTo(nextId)} disabled={!nextId} accessibilityRole="button" accessibilityLabel="Next app" hitSlop={4} style={[styles.navBtn, !nextId && styles.dim]}>
            <Ionicons name="chevron-down" size={24} color={Colors.accent} />
          </Pressable>
          <Pressable onPress={onShare} accessibilityRole="button" accessibilityLabel="Share" hitSlop={8} style={styles.navBtn}>
            <Ionicons name="share-outline" size={24} color={Colors.accent} />
          </Pressable>
          <Pressable onPress={() => toggleTrack(app.id)} accessibilityRole="button" accessibilityLabel={isTracked ? "Untrack app" : "Track app"} accessibilityState={{ selected: isTracked }} hitSlop={8} style={styles.navBtn}>
            <Ionicons name={isTracked ? "bookmark" : "bookmark-outline"} size={24} color={Colors.accent} />
          </Pressable>
        </View>
      </View>
      <ScrollView key={app.id} contentContainerStyle={{ paddingBottom: insets.bottom + 32, gap: 20 }}>
        <View style={styles.hero}>
          <AppIcon app={app} size={100} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={styles.name} numberOfLines={2}>{app.displayName}</Text>
            <Text style={styles.repo} numberOfLines={1} selectable>{isSource ? `From ${source?.name ?? app.repo}` : app.repo}</Text>
            <Pressable onPress={() => setCatOpen(true)} accessibilityRole="button" accessibilityLabel={`Category: ${app.category}. Change category`} style={styles.catPill}>
              <Text style={styles.catPillText} numberOfLines={1}>Category: {app.category}</Text>
              <Ionicons name="chevron-down" size={14} color={Colors.accent} />
            </Pressable>
            <View style={{ flexDirection: "row", marginTop: 6 }}>
              <GetButton label={release ? `GET (${release.fileSizeFormatted})` : "GET"} onPress={() => openSideload(app.id)} a11y={`Get ${app.displayName}`} />
              <RemoveButton name={app.displayName} onPress={() => confirmRemove(app.id, app.displayName, back)} />
            </View>
          </View>
        </View>
        {hasUpdate && release ? (
          <View style={styles.banner}>
            <View style={styles.rowBetween}>
              <Text style={styles.bannerTitle}>Update Available ({release.versionTag})</Text>
              <GetButton
                label="UPDATE"
                onPress={() => {
                  openSideload(app.id);
                  applyUpdate(app.id);
                }}
                a11y={`Update ${app.displayName}`}
              />
            </View>
            <Text style={styles.sub}>{trackedEntry?.currentVersion || "—"} → {release.versionTag} · {release.fileSizeFormatted}</Text>
            {release.body ? <Text style={styles.body} numberOfLines={3}>{cleanMarkdown(release.body)}</Text> : null}
          </View>
        ) : null}
        <View style={styles.ghRow}>
          {isSource ? (
            <>
              <Pressable
                onPress={() => (source ? router.push({ pathname: "/source/[id]", params: { id: source.id } }) : undefined)}
                disabled={!source}
                accessibilityRole="button"
                accessibilityLabel="Open source"
                style={[styles.ghBtn, !source && { opacity: 0.5 }]}
              >
                <Ionicons name="albums-outline" size={20} color="#fff" />
                <Text style={styles.ghText}>Open Source</Text>
              </Pressable>
              <Pressable
                onPress={() => router.push({ pathname: "/source-app", params: { sourceId: app.sourceId ?? "", appId: app.sourceAppId ?? "" } })}
                accessibilityRole="button"
                accessibilityLabel="Open all versions"
                style={styles.relBtn}
              >
                <Ionicons name="list-outline" size={18} color={Colors.accent} />
                <Text style={styles.relText}>All Versions</Text>
              </Pressable>
            </>
          ) : (
            <>
              <Pressable onPress={() => openUrl(`https://github.com/${app.repo}`)} accessibilityRole="link" accessibilityLabel="Open GitHub Source" style={styles.ghBtn}>
                <Ionicons name="logo-github" size={20} color="#fff" />
                <Text style={styles.ghText}>Open GitHub Source</Text>
              </Pressable>
              <Pressable onPress={() => openUrl(release?.releaseUrl || `https://github.com/${app.repo}/releases`)} accessibilityRole="link" accessibilityLabel="Open releases on GitHub" style={styles.relBtn}>
                <Ionicons name="pricetag-outline" size={18} color={Colors.accent} />
                <Text style={styles.relText}>Releases</Text>
              </Pressable>
            </>
          )}
        </View>
        {msg ? <Text style={styles.msg} selectable>{msg}</Text> : null}

        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.ribbon}>
          {metrics.map((m) => (
            <View key={m.bot} style={styles.metric}>
              <Text style={styles.metricBot}>{m.bot}</Text>
              <Text style={styles.metricTop} numberOfLines={1}>{m.top}{m.mid === "★" ? " ★" : ""}</Text>
              {m.mid && m.mid !== "★" ? <Text style={styles.metricBot}>{m.mid}</Text> : null}
            </View>
          ))}
        </ScrollView>

        <View style={styles.section}>
          <Text style={styles.h}>What&apos;s New</Text>
          {release ? (
            <>
              <View style={styles.rowBetween}>
                <Text style={styles.ver}>{release.versionTag}</Text>
                <FileTypeBadge type={releaseFileType(release)} />
                <Text style={styles.sub}>{timeAgo(release.publishedAt)} · {formatDate(release.publishedAt)}</Text>
              </View>
              <Text style={styles.body} selectable>{showNotesTr && notesTr ? notesTr : notesText || "No release notes provided."}</Text>
              {notesLoading ? (
                <View style={styles.trRow} testID="notes-translate-loading">
                  <ActivityIndicator size="small" color={Colors.accent} />
                  <Text style={styles.more}>Translating…</Text>
                </View>
              ) : notesText ? (
                <Pressable onPress={onNotesPress} testID="notes-translate-button" accessibilityRole="button" hitSlop={8} style={styles.trBtn}>
                  <Ionicons name="language-outline" size={16} color={Colors.accent} />
                  <Text style={styles.more}>{notesTr && showNotesTr ? "Show Original" : notesTr ? "Show Translation" : "Translate"}</Text>
                </Pressable>
              ) : null}
              {notesError ? <Text style={styles.trErr} testID="notes-translate-error">{notesError}</Text> : null}
            </>
          ) : (
            <Text style={styles.sub}>No matching release file has been indexed for this repository yet.</Text>
          )}
        </View>

        {app.storeLinks && app.storeLinks.length > 0 ? (
          <View style={styles.section} testID="store-links">
            <Text style={styles.h}>App Store &amp; IPA Links</Text>
            {app.storeLinks.map((l) => (
              <Pressable key={l.url} onPress={() => openUrl(l.url)} accessibilityRole="link" accessibilityLabel={`Open ${STORE_LINK_LABEL[l.kind]} link`} style={styles.relBtn}>
                <Ionicons name={l.kind === "ipa" ? "download-outline" : "logo-apple-appstore"} size={18} color={Colors.accent} />
                <Text style={styles.relText} numberOfLines={1}>{STORE_LINK_LABEL[l.kind]}: {l.url.replace(/^\w+:\/\//, "")}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {shots.length > 0 ? (
          <View>
            <Text style={[styles.h, { paddingHorizontal: SCREEN_PAD, marginBottom: 8 }]}>Preview</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: SCREEN_PAD, gap: 10 }}>
              {shots.map((u) => (
                <Image
                  key={u}
                  source={{ uri: u }}
                  contentFit="cover"
                  accessibilityLabel={`${app.displayName} preview`}
                  onError={() => setFailedShots((f) => (f.includes(u) ? f : [...f, u]))}
                  style={styles.shot}
                />
              ))}
            </ScrollView>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.h}>Description</Text>
          <Text style={styles.body} numberOfLines={expanded ? undefined : 4} selectable>{showTranslated && translated ? translated : readme}</Text>
          {translating ? (
            <View style={styles.trRow} testID="translate-loading">
              <ActivityIndicator size="small" color={Colors.accent} />
              <Text style={styles.more}>Translating…</Text>
            </View>
          ) : readme ? (
            <View style={styles.trRow}>
            <Pressable onPress={onTranslatePress} testID="translate-button" accessibilityRole="button" hitSlop={8} style={styles.trBtn}>
              <Ionicons name="language-outline" size={16} color={Colors.accent} />
              <Text style={styles.more}>{translated && showTranslated ? "Show Original" : translated ? "Show Translation" : "Translate"}</Text>
            </Pressable>
            {langPicker}
            </View>
          ) : null}
          {translateError ? <Text style={styles.trErr} testID="translate-error">{translateError}</Text> : null}
          {long ? (
            <Pressable onPress={() => setExpanded((v) => !v)} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.more}>{expanded ? "less" : "more"}</Text>
            </Pressable>
          ) : null}
        </View>

        <View style={styles.infoCard}>
          {info.map(([k, v], i) => (
            <View key={k} style={[styles.infoRow, i < info.length - 1 && styles.div]}>
              <Text style={styles.infoK}>{k}</Text>
              <Text style={styles.infoV} selectable numberOfLines={k === "SHA-256" ? 3 : 1}>{v}</Text>
            </View>
          ))}
        </View>
      </ScrollView>
      <Modal visible={langOpen} transparent animationType="fade" onRequestClose={() => setLangOpen(false)}>
        <View style={styles.modalWrap}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setLangOpen(false)} accessibilityLabel="Close language list" testID="language-backdrop" />
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
            <Text style={styles.h}>Translate into</Text>
            <ScrollView style={styles.langList}>
              {[{ code: "", name: "Phone language" }, ...LANGUAGES].map((l) => (
                <Pressable key={l.code || "phone"} onPress={() => pickLanguage(l.code)} testID={`language-${l.code || "phone"}`} accessibilityRole="button" style={styles.langRow}>
                  <Text style={styles.body}>{l.name}</Text>
                  {l.code === lang ? <Ionicons name="checkmark" size={20} color={Colors.accent} /> : null}
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <CategorySheet
        visible={catOpen}
        current={app.category}
        onClose={() => setCatOpen(false)}
        onPick={(c) => {
          setAppCategory(app.id, c);
          setCatOpen(false);
          setMsg(`Moved to ${c}.`);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.card },
  nav: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 8, backgroundColor: Colors.card },
  navRight: { flexDirection: "row" },
  dim: { opacity: 0.3 },
  navBtn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  back: { minWidth: 44, minHeight: 44, justifyContent: "center", paddingLeft: 8 },
  hero: { flexDirection: "row", gap: 16, paddingHorizontal: SCREEN_PAD, alignItems: "flex-start" },
  name: { fontFamily: Fonts.bold, fontSize: 22, color: Colors.text },
  repo: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub },
  catPill: { alignSelf: "flex-start", maxWidth: "100%", minHeight: 32, flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, borderRadius: 16, backgroundColor: Colors.get },
  catPillText: { flexShrink: 1, fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.accent },
  ghRow: { flexDirection: "row", gap: 10, paddingHorizontal: SCREEN_PAD },
  ghBtn: { flex: 1, minHeight: 46, borderRadius: 12, backgroundColor: Colors.elevated, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  ghText: { fontFamily: Fonts.semiBold, fontSize: 15, color: "#fff" },
  relBtn: { minHeight: 46, paddingHorizontal: 14, borderRadius: 12, backgroundColor: Colors.get, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  relText: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.accent },
  cat: { alignSelf: "flex-start", backgroundColor: Colors.bg, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  catText: { fontFamily: Fonts.semiBold, fontSize: 12, color: Colors.sub },
  banner: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.bg, borderRadius: 14, padding: 14, gap: 6 },
  bannerTitle: { fontFamily: Fonts.bold, fontSize: 16, color: Colors.accent, flexShrink: 1 },
  msg: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub, paddingHorizontal: SCREEN_PAD },
  ribbon: { paddingHorizontal: SCREEN_PAD },
  metric: { minWidth: 96, paddingHorizontal: 14, alignItems: "center", gap: 2, borderRightWidth: StyleSheet.hairlineWidth, borderRightColor: Colors.border },
  metricTop: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  metricBot: { fontFamily: Fonts.semiBold, fontSize: 11, color: Colors.sub },
  section: { paddingHorizontal: SCREEN_PAD, gap: 6 },
  trRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  trBtn: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  trErr: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.danger, lineHeight: 18 },
  modalWrap: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.5)" },
  sheet: { backgroundColor: Colors.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: SCREEN_PAD, gap: 8, maxHeight: "70%" },
  langList: { flexGrow: 0 },
  langRow: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  h: { fontFamily: Fonts.bold, fontSize: 22, color: Colors.text },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  ver: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub, flexShrink: 1 },
  body: { fontFamily: Fonts.regular, fontSize: 15, color: Colors.text, lineHeight: 21 },
  more: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.accent },
  shot: { width: 260, height: 180, borderRadius: 14, borderCurve: "continuous", backgroundColor: Colors.bg },
  infoCard: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.bg, borderRadius: 12, paddingHorizontal: 14 },
  infoRow: { flexDirection: "row", justifyContent: "space-between", gap: 16, paddingVertical: 12 },
  div: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  infoK: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub, width: 110 },
  infoV: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text, textAlign: "right" },
});
