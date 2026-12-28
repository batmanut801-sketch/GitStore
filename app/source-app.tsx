import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SourceAppIcon } from "@/components/source-app-icon";
import { EmptyState, GetButton } from "@/components/ui";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { folderLocationLabel } from "@/lib/app-folder";
import { sourceCardId } from "@/lib/source-cards";
import { cancelDownload, deleteDownload, formatBytes as formatProgressBytes, saveOrShareDownload, startDownload, useDownloads } from "@/lib/downloader";
import { cleanMarkdown, formatBytes, formatDate } from "@/lib/format";
import { useSourceStore } from "@/store/useSourceStore";
import { useAppStore } from "@/store/useAppStore";
import type { SourceVersion } from "@/store/types";

export default function SourceAppScreen() {
  const { sourceId, appId } = useLocalSearchParams<{ sourceId: string; appId: string }>();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const source = useSourceStore((s) => s.sources.find((x) => x.id === sourceId));
  const app = source?.apps.find((a) => a.id === appId);
  const cardId = source && app ? sourceCardId(source.id, app.id) : "";
  const hasCard = useAppStore((s) => (cardId ? s.apps.some((a) => a.id === cardId) : false));
  const jobs = useDownloads((st) => st.jobs);
  const [notice, setNotice] = useState<string | null>(null);

  // Use the catalog card id when the app has a card, so downloads show on both pages.
  const jobAppId = hasCard ? cardId : `source-${sourceId ?? ""}-${appId ?? ""}`;
  const appJobs = jobs.filter((j) => j.appId === jobAppId).slice(0, 4);

  const back = () => (router.canGoBack() ? router.back() : router.replace({ pathname: "/source/[id]", params: { id: sourceId ?? "" } }));

  const getVersion = useCallback(
    (v: SourceVersion) => {
      const name = app?.name ?? "app";
      let fromUrl = "";
      try {
        fromUrl = decodeURIComponent(new URL(v.downloadURL).pathname.split("/").pop() ?? "");
      } catch {
        fromUrl = "";
      }
      const fileName = fromUrl || `${name}-${v.version}.ipa`;
      // Use the downloadURL as is, even when its IPA bundle ID differs from the source app bundle ID.
      startDownload(jobAppId, v.downloadURL, fileName, () => {
        const st = useAppStore.getState();
        return { pieces: st.downloadPieces, speedLimitKbps: st.downloadSpeedLimitKbps };
      }, { expectedSize: v.size, sha256: v.sha256 });
      setNotice(null);
    },
    [app?.name, jobAppId],
  );

  const openFile = useCallback(async (uri: string, name: string) => {
    try {
      const msg = await saveOrShareDownload(uri, name);
      setNotice(msg || null);
    } catch (e) {
      console.warn("Open file failed", e);
      setNotice(e instanceof Error && e.message ? e.message : "Could not open or share the file.");
    }
  }, []);

  const removeJobFile = useCallback((id: string) => {
    try {
      deleteDownload(id);
      setNotice(null);
    } catch (e) {
      console.warn("Delete file failed", e);
      setNotice(e instanceof Error ? e.message : "Could not delete the file.");
    }
  }, []);

  if (!source || !app) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
          <Ionicons name="chevron-back" size={26} color={Colors.accent} />
        </Pressable>
        <EmptyState icon="cube-outline" title="App not found" message="This app is no longer in this source." actionLabel="Go Back" onAction={back} />
      </View>
    );
  }

  const description = cleanMarkdown(app.description) || cleanMarkdown(app.subtitle);

  return (
    <View style={styles.root}>
      <View style={[styles.nav, { paddingTop: insets.top + 4 }]}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={styles.navBtn}>
          <Ionicons name="chevron-back" size={26} color={Colors.accent} />
        </Pressable>
        <Text style={styles.navTitle} numberOfLines={1}>{source.name}</Text>
        <View style={styles.navBtn} />
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32, gap: 16 }} keyboardShouldPersistTaps="handled">
        <View style={styles.hero}>
          <SourceAppIcon iconURL={app.iconURL} name={app.name} size={92} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={styles.name} numberOfLines={2}>{app.name}</Text>
            {app.developerName ? <Text style={styles.sub} numberOfLines={1}>{app.developerName}</Text> : null}
            {app.category ? (
              <View style={styles.catPill}>
                <Text style={styles.catText} numberOfLines={1}>{app.category}</Text>
              </View>
            ) : null}
            {app.bundleIdentifier ? <Text style={styles.bundle} numberOfLines={1} selectable>{app.bundleIdentifier}</Text> : null}
          </View>
        </View>

        {hasCard ? (
          <Pressable
            testID="open-app-card"
            onPress={() => router.push({ pathname: "/app/[id]", params: { id: cardId } })}
            accessibilityRole="button"
            accessibilityLabel={`Open ${app.name} app page`}
            style={styles.cardBtn}
          >
            <Ionicons name="apps-outline" size={16} color={Colors.accent} />
            <Text style={styles.linkText}>Open app page</Text>
          </Pressable>
        ) : null}

        {description ? (
          <View style={styles.section}>
            <Text style={styles.h}>Description</Text>
            <Text style={styles.body} selectable>{description}</Text>
          </View>
        ) : null}

        <View style={styles.section}>
          <Text style={styles.h}>Versions</Text>
          <Text style={styles.hint}>GET downloads the file to {folderLocationLabel()}.</Text>
          {app.versions.map((v, i) => (
            <View key={`${v.version}-${v.buildVersion}-${i}`} testID={`source-version-${v.version}`} style={styles.versionCard}>
              <View style={styles.versionTop}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={styles.version}>Version {v.version}</Text>
                  <Text style={styles.sub}>
                    {[formatDate(v.date), v.size > 0 ? formatBytes(v.size) : "Unknown size", app.developerName].filter(Boolean).join(" · ")}
                  </Text>
                  {v.buildVersion || v.releaseChannel ? (
                    <Text style={styles.sub}>{[v.buildVersion ? `Build ${v.buildVersion}` : "", v.releaseChannel].filter(Boolean).join(" · ")}</Text>
                  ) : null}
                </View>
                <GetButton label="GET" onPress={() => getVersion(v)} a11y={`Get ${app.name} ${v.version}`} />
              </View>
              {v.localizedDescription ? (
                <Text style={styles.versionNotes} selectable>{cleanMarkdown(v.localizedDescription)}</Text>
              ) : null}
            </View>
          ))}
        </View>

        {appJobs.length > 0 ? (
          <View style={styles.section}>
            <Text style={styles.h}>Downloads</Text>
            {notice ? <Text style={styles.hint} selectable>{notice}</Text> : null}
            {appJobs.map((j) => {
              const pct = j.total ? Math.min(1, j.received / j.total) : 0;
              return (
                <View key={j.id} style={styles.job} testID={`source-download-${j.status}`}>
                  <Text style={styles.jobName} numberOfLines={1}>{j.fileName}</Text>
                  <View style={styles.bar}><View style={[styles.fill, { width: `${Math.round(pct * 100)}%` }]} /></View>
                  <Text style={styles.sub}>
                    {j.status === "done" ? `Done · ${formatProgressBytes(j.received)}`
                      : j.status === "error" ? `Failed: ${j.error ?? "unknown error"}`
                        : j.status === "cancelled" ? "Cancelled"
                          : `${formatProgressBytes(j.received)}${j.total ? ` of ${formatProgressBytes(j.total)}` : ""} · ${formatProgressBytes(j.speed)}/s · ${j.activePieces}/${j.pieces} pieces`}
                  </Text>
                  <View style={styles.jobBtns}>
                    {j.status === "done" && j.savedUri ? (
                      <Pressable onPress={() => void openFile(j.savedUri ?? "", j.fileName)} accessibilityRole="button" style={styles.linkBtn}>
                        <Text style={styles.linkText}>{process.env.EXPO_OS === "web" ? "Open file" : "Share / open file"}</Text>
                      </Pressable>
                    ) : null}
                    {j.status === "done" ? (
                      <Pressable onPress={() => removeJobFile(j.id)} accessibilityRole="button" accessibilityLabel={`Delete ${j.fileName}`} style={styles.linkBtn}>
                        <Text style={[styles.linkText, { color: Colors.danger }]}>Delete</Text>
                      </Pressable>
                    ) : j.status === "downloading" || j.status === "starting" ? (
                      <Pressable onPress={() => cancelDownload(j.id)} accessibilityRole="button" style={styles.linkBtn}>
                        <Text style={[styles.linkText, { color: Colors.danger }]}>Cancel</Text>
                      </Pressable>
                    ) : (
                      <Pressable onPress={() => useDownloads.getState().remove(j.id)} accessibilityRole="button" style={styles.linkBtn}>
                        <Text style={styles.linkText}>Dismiss</Text>
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            })}
          </View>
        ) : notice ? (
          <Text style={[styles.hint, { paddingHorizontal: SCREEN_PAD }]} selectable>{notice}</Text>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8 },
  navBtn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  navTitle: { fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text, flexShrink: 1 },
  back: { minWidth: 44, minHeight: 44, justifyContent: "center", paddingLeft: 8 },
  hero: { flexDirection: "row", alignItems: "flex-start", gap: 16, paddingHorizontal: SCREEN_PAD, paddingTop: 8 },
  name: { fontFamily: Fonts.bold, fontSize: 22, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 18, color: Colors.sub },
  bundle: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.tertiary, paddingTop: 2 },
  catPill: { alignSelf: "flex-start", backgroundColor: Colors.get, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3, marginTop: 2 },
  catText: { fontFamily: Fonts.semiBold, fontSize: 12, color: Colors.accent },
  section: { paddingHorizontal: SCREEN_PAD, gap: 8 },
  h: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  hint: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub },
  body: { fontFamily: Fonts.regular, fontSize: 15, lineHeight: 21, color: Colors.text },
  versionCard: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, padding: 14, gap: 8 },
  versionTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  version: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
  versionNotes: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 20, color: Colors.sub },
  job: { backgroundColor: Colors.card, borderRadius: Radius.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, padding: 12, gap: 6 },
  jobName: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  bar: { height: 6, borderRadius: 3, backgroundColor: Colors.border, overflow: "hidden" },
  fill: { height: 6, backgroundColor: Colors.accent },
  jobBtns: { flexDirection: "row", gap: 16 },
  cardBtn: { flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 6, minHeight: 36, marginHorizontal: SCREEN_PAD, paddingHorizontal: 12, borderRadius: 18, backgroundColor: Colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  linkBtn: { minHeight: 36, justifyContent: "center" },
  linkText: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.accent },
});
