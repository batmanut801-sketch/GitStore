import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Directory, File, Paths } from "expo-file-system";
import * as Linking from "expo-linking";
import * as Sharing from "expo-sharing";
import { createContext, type ReactNode, use, useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { DownloaderSettings } from "@/components/downloader-panel";
import { AppIcon } from "@/components/ui";
import { Colors } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { FileTypeBadge } from "@/components/file-type-badge";
import { releaseFileType } from "@/lib/file-types";
import { cancelDownload, deleteDownload, formatBytes, saveOrShareDownload, startDownload, useDownloads } from "@/lib/downloader";
import { methodLabel, OPEN_METHODS, type OpenMethod, schemeUrlFor } from "@/lib/sideload";
import { latestRelease, useAppStore } from "@/store/useAppStore";
import { useSourceStore } from "@/store/useSourceStore";

const Ctx = createContext<(appId: string) => void>(() => undefined);
export const useSideload = () => use(Ctx);

type RememberMode = "once" | "app" | "all";
const REMEMBER: { id: RememberMode; label: string }[] = [
  { id: "once", label: "Just once" },
  { id: "app", label: "This app" },
  { id: "all", label: "All apps" },
];

export function SideloadProvider({ children }: { children: ReactNode }) {
  const [appId, setAppId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sharing, setSharing] = useState(false);
  const [remember, setRemember] = useState<RememberMode>("once");
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const app = useAppStore((s) => s.apps.find((a) => a.id === appId));
  const appSourceId = app?.sourceId;
  const source = useSourceStore((s) => (appSourceId ? s.sources.find((x) => x.id === appSourceId) : undefined));
  const releases = useAppStore((s) => s.releases);
  const openWith = useAppStore((s) => s.openWith);
  const openWithByApp = useAppStore((s) => s.openWithByApp);
  const customScheme = useAppStore((s) => s.customScheme);
  const setOpenWith = useAppStore((s) => s.setOpenWith);
  const setAppOpenWith = useAppStore((s) => s.setAppOpenWith);
  const setCustomScheme = useAppStore((s) => s.setCustomScheme);
  const jobs = useDownloads((s) => s.jobs);
  const release = appId ? latestRelease(releases, appId) : undefined;
  const appJobs = useMemo(() => jobs.filter((j) => j.appId === appId).slice(0, 3), [jobs, appId]);
  const preferred: OpenMethod | null = appId ? (openWithByApp[appId] ?? (openWith === "ask" ? null : openWith)) : null;

  const open = useCallback((id: string) => {
    setNotice(null);
    setAppId(id);
  }, []);
  const close = useCallback(() => setAppId(null), []);

  const openSource = useCallback(
    (sourceId: string, sourceAppId?: string) => {
      close();
      if (sourceAppId) router.push({ pathname: "/source-app", params: { sourceId, appId: sourceAppId } });
      else router.push({ pathname: "/source/[id]", params: { id: sourceId } });
    },
    [close, router],
  );

  const openUrl = useCallback(async (url: string, failMsg: string) => {
    try {
      await Linking.openURL(url);
    } catch (error) {
      console.warn("Open URL failed", error);
      setNotice(failMsg);
    }
  }, []);

  const copy = useCallback(async (text: string) => {
    try {
      await Clipboard.setStringAsync(text);
      setNotice("Copied to clipboard.");
    } catch (error) {
      console.warn("Copy failed", error);
      setNotice("Could not copy to the clipboard.");
    }
  }, []);

  const shareFile = useCallback(async (url: string, name: string) => {
    setNotice(null);
    setSharing(true);
    try {
      if (process.env.EXPO_OS === "web" || !(await Sharing.isAvailableAsync())) {
        await Clipboard.setStringAsync(url);
        setNotice("Sharing files isn't available here, so the download link was copied instead.");
        return;
      }
      const target = new File(new Directory(Paths.cache), name.replace(/[^\w.-]+/g, "_"));
      if (target.exists) target.delete();
      const saved = await File.downloadFileAsync(url, target);
      await Sharing.shareAsync(saved.uri, { dialogTitle: `Share ${name}` });
    } catch (error) {
      console.warn("Share file failed", error);
      setNotice("Could not download the file to share. Try another option or Copy URL.");
    } finally {
      setSharing(false);
    }
  }, []);

  const saveJob = useCallback(async (uri: string, name: string) => {
    try {
      const msg = await saveOrShareDownload(uri, name);
      setNotice(msg || null);
    } catch (error) {
      console.warn("Save file failed", error);
      setNotice("Could not save or share the file. It is still in the GitStore folder of the Files app.");
    }
  }, []);

  const removeJobFile = useCallback((id: string) => {
    try {
      deleteDownload(id);
      setNotice(null);
    } catch (error) {
      console.warn("Delete file failed", error);
      setNotice("Could not delete the file from storage.");
    }
  }, []);

  const runMethod = useCallback(
    async (method: OpenMethod) => {
      if (!release || !appId) return;
      setNotice(null);
      if (remember === "app") setAppOpenWith(appId, method);
      if (remember === "all") setOpenWith(method);
      if (method === "downloader") {
        startDownload(appId, release.ipaUrl, release.ipaName, () => {
          const st = useAppStore.getState();
          return { pieces: st.downloadPieces, speedLimitKbps: st.downloadSpeedLimitKbps };
        }, { expectedSize: release.fileSizeBytes, sha256: release.sha256 });
        return;
      }
      if (method === "browser") return openUrl(release.ipaUrl, "Could not open the download link.");
      const url = schemeUrlFor(method, release.ipaUrl, customScheme);
      if (!url) {
        setNotice("Enter a valid URL scheme first, e.g. myapp://install?url={url}");
        return;
      }
      try {
        await Linking.openURL(url);
      } catch (error) {
        console.warn("Open with failed", error);
        setNotice(`${methodLabel(method)} isn't installed or can't open this link. Try the built-in downloader or Copy URL.`);
      }
    },
    [release, appId, remember, customScheme, setAppOpenWith, setOpenWith, openUrl],
  );

  return (
    <Ctx value={open}>
      {children}
      <Modal visible={appId !== null} transparent animationType="slide" onRequestClose={close}>
        <View style={s.root}>
          <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="Close" />
          <View style={[s.panel, { paddingBottom: Math.max(insets.bottom, 12) + 16 }]}>
            {app ? (
              <View style={s.head}>
                <AppIcon app={app} size={48} />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.name} numberOfLines={1}>{app.displayName}</Text>
                  <Text style={s.sub} numberOfLines={1}>
                    {release ? `${release.versionTag} · ${release.fileSizeFormatted}` : "No release file indexed"}
                  </Text>
                  {release ? <Text style={s.sub} numberOfLines={1} selectable>{release.ipaName}</Text> : null}
                </View>
                {release ? <FileTypeBadge type={releaseFileType(release)} /> : null}
                <Pressable onPress={close} hitSlop={12} accessibilityRole="button" accessibilityLabel="Close">
                  <Ionicons name="close-circle" size={28} color={Colors.sub} />
                </Pressable>
              </View>
            ) : null}
            <ScrollView style={s.scroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
              {!release || !app ? (
                <Text style={s.sub}>This app has no downloadable release file yet.</Text>
              ) : (
                <>
                  {preferred ? (
                    <Pressable testID="open-preferred" onPress={() => void runMethod(preferred)} accessibilityRole="button" style={s.primary}>
                      <Text style={s.primaryText}>Open with {methodLabel(preferred)}</Text>
                    </Pressable>
                  ) : null}
                  <Text style={s.section}>{preferred ? "Or choose another app" : "Open with"}</Text>
                  {OPEN_METHODS.map((m) => (
                    <Pressable key={m.id} testID={`open-method-${m.id}`} onPress={() => void runMethod(m.id)} accessibilityRole="button" style={({ pressed }) => [s.action, pressed && { opacity: 0.6 }]}>
                      <Ionicons name={m.icon} size={22} color={Colors.accent} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={s.actionText}>{m.label}</Text>
                        <Text style={s.sub} numberOfLines={1}>{m.hint}</Text>
                      </View>
                      {preferred === m.id ? <Ionicons name="checkmark-circle" size={20} color={Colors.accent} /> : null}
                    </Pressable>
                  ))}
                  <View style={s.segment}>
                    {REMEMBER.map((r) => (
                      <Pressable key={r.id} testID={`remember-${r.id}`} onPress={() => setRemember(r.id)} accessibilityRole="button" accessibilityState={{ selected: remember === r.id }} style={[s.seg, remember === r.id && s.segOn]}>
                        <Text style={[s.segText, remember === r.id && { color: "#fff" }]}>{r.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <Text style={s.hint}>Tap an app above to open with it. “This app” or “All apps” remembers the choice.</Text>
                  {preferred && (openWithByApp[app.id] || openWith !== "ask") ? (
                    <Pressable
                      testID="reset-open-with"
                      onPress={() => {
                        setAppOpenWith(app.id, null);
                        setOpenWith("ask");
                      }}
                      accessibilityRole="button"
                      style={s.linkBtn}
                    >
                      <Text style={s.linkText}>Ask me every time again</Text>
                    </Pressable>
                  ) : null}

                  <Text style={s.section}>Custom URL scheme</Text>
                  <TextInput testID="custom-scheme" value={customScheme} onChangeText={setCustomScheme} placeholder="myapp://install?url={url}" placeholderTextColor={Colors.sub} autoCapitalize="none" autoCorrect={false} style={s.input} />

                  <Text style={s.section}>Downloader settings</Text>
                  <DownloaderSettings />

                  {appJobs.map((j) => {
                    const pct = j.total ? Math.min(1, j.received / j.total) : 0;
                    return (
                      <View key={j.id} style={s.job} testID={`download-job-${j.status}`}>
                        <Text style={s.actionText} numberOfLines={1}>{j.fileName}</Text>
                        <View style={s.bar}><View style={[s.fill, { width: `${Math.round(pct * 100)}%` }]} /></View>
                        <Text style={s.sub}>
                          {j.status === "done" ? `Done · ${formatBytes(j.received)}`
                            : j.status === "error" ? `Failed: ${j.error ?? "unknown error"}`
                              : j.status === "cancelled" ? "Cancelled"
                                : `${formatBytes(j.received)}${j.total ? ` of ${formatBytes(j.total)}` : ""} · ${formatBytes(j.speed)}/s · ${j.activePieces}/${j.pieces} pieces${j.rangeSupported ? "" : " (server sends one piece)"}`}
                        </Text>
                        {j.status === "done" && j.savedUri ? (
                          <View style={s.jobBtns}>
                            <Pressable onPress={() => void saveJob(j.savedUri ?? "", j.fileName)} accessibilityRole="button" style={s.linkBtn}><Text style={s.linkText}>{process.env.EXPO_OS === "web" ? "Open file" : "Share / open file"}</Text></Pressable>
                            <Pressable onPress={() => useDownloads.getState().remove(j.id)} accessibilityRole="button" style={s.linkBtn}><Text style={s.linkText}>Dismiss</Text></Pressable>
                            <Pressable testID="delete-download" onPress={() => removeJobFile(j.id)} accessibilityRole="button" accessibilityLabel={`Delete ${j.fileName}`} style={s.linkBtn}><Text style={[s.linkText, { color: Colors.danger }]}>Delete</Text></Pressable>
                          </View>
                        ) : j.status === "downloading" || j.status === "starting" ? (
                          <Pressable onPress={() => cancelDownload(j.id)} accessibilityRole="button" style={s.linkBtn}><Text style={[s.linkText, { color: Colors.danger }]}>Cancel</Text></Pressable>
                        ) : (
                          <Pressable onPress={() => useDownloads.getState().remove(j.id)} accessibilityRole="button" style={s.linkBtn}><Text style={s.linkText}>Dismiss</Text></Pressable>
                        )}
                      </View>
                    );
                  })}

                  <Text style={s.section}>More</Text>
                  <Pressable onPress={() => void shareFile(release.ipaUrl, release.ipaName)} accessibilityRole="button" style={s.action}><Ionicons name="share-outline" size={22} color={Colors.accent} /><Text style={s.actionText}>Share File</Text></Pressable>
                  <Pressable onPress={() => void copy(release.ipaUrl)} accessibilityRole="button" style={s.action}><Ionicons name="copy-outline" size={22} color={Colors.accent} /><Text style={s.actionText}>Copy file link</Text></Pressable>
                  {app.sourceId ? (
                    <>
                      {app.sourceAppId ? (
                        <Pressable testID="open-source-versions" onPress={() => openSource(app.sourceId ?? "", app.sourceAppId)} accessibilityRole="button" style={s.action}><Ionicons name="list-outline" size={22} color={Colors.accent} /><Text style={s.actionText}>Open all versions</Text></Pressable>
                      ) : null}
                      <Pressable testID="open-source" onPress={() => openSource(app.sourceId ?? "")} accessibilityRole="button" style={s.action}><Ionicons name="albums-outline" size={22} color={Colors.accent} /><Text style={s.actionText}>Open {source?.name ?? "source"}</Text></Pressable>
                    </>
                  ) : (
                    <>
                      <Pressable testID="open-github-repo" onPress={() => void openUrl(`https://github.com/${app.repo}`, "Could not open GitHub.")} accessibilityRole="link" style={s.action}><Ionicons name="logo-github" size={22} color={Colors.accent} /><Text style={s.actionText}>Open repository on GitHub</Text></Pressable>
                      <Pressable testID="open-github-release" onPress={() => void openUrl(release.releaseUrl || `https://github.com/${app.repo}/releases`, "Could not open GitHub.")} accessibilityRole="link" style={s.action}><Ionicons name="pricetag-outline" size={22} color={Colors.accent} /><Text style={s.actionText}>Open release on GitHub</Text></Pressable>
                    </>
                  )}
                </>
              )}
              {sharing ? <ActivityIndicator color={Colors.accent} style={{ paddingTop: 8 }} /> : null}
              {notice ? <Text style={s.notice} selectable>{notice}</Text> : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Ctx>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end", backgroundColor: Colors.overlay },
  panel: { backgroundColor: Colors.card, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 16, gap: 4, maxHeight: "90%" },
  head: { flexDirection: "row", alignItems: "center", gap: 12, paddingBottom: 12 },
  name: { fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub },
  action: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 50, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: Colors.border },
  actionText: { fontFamily: Fonts.medium, fontSize: 17, color: Colors.accent },
  scroll: { flexShrink: 1 },
  section: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.sub, textTransform: "uppercase", paddingTop: 14, paddingBottom: 4 },
  primary: { backgroundColor: Colors.accent, borderRadius: 12, minHeight: 48, alignItems: "center", justifyContent: "center", marginTop: 4 },
  primaryText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
  segment: { flexDirection: "row", gap: 6, paddingTop: 10 },
  seg: { flex: 1, minHeight: 40, borderRadius: 10, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  segOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  segText: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.accent },
  hint: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub, paddingTop: 6 },
  linkBtn: { minHeight: 44, justifyContent: "center" },
  linkText: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.accent },
  input: { minHeight: 44, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, paddingHorizontal: 12, color: Colors.text, fontFamily: Fonts.regular, fontSize: 15 },
  setRow: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
  setLabel: { flex: 1, fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  step: { width: 44, height: 44, borderRadius: 10, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  num: { width: 64, textAlign: "center" },
  job: { marginTop: 10, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, gap: 6 },
  jobBtns: { flexDirection: "row", gap: 16 },
  bar: { height: 6, borderRadius: 3, backgroundColor: Colors.border, overflow: "hidden" },
  fill: { height: 6, backgroundColor: Colors.accent },
  notice: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub, textAlign: "center", paddingTop: 8 },
});
