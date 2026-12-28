import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Colors } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { folderLocationLabel } from "@/lib/app-folder";
import { cancelDownload, deleteDownload, formatBytes, retryDownload, saveOrShareDownload, useDownloads } from "@/lib/downloader";
import { useAppStore } from "@/store/useAppStore";

const SPEED_PRESETS: { label: string; kbps: number }[] = [
  { label: "Unlimited", kbps: 0 },
  { label: "512 KB/s", kbps: 512 },
  { label: "1 MB/s", kbps: 1024 },
  { label: "5 MB/s", kbps: 5120 },
  { label: "10 MB/s", kbps: 10240 },
];
const PIECE_PRESETS = [1, 2, 4, 8, 16];

/** Pieces and speed-limit controls for the built-in downloader; saved in the app store. */
export function DownloaderSettings() {
  const pieces = useAppStore((s) => s.downloadPieces);
  const speed = useAppStore((s) => s.downloadSpeedLimitKbps);
  const setPieces = useAppStore((s) => s.setDownloadPieces);
  const setSpeed = useAppStore((s) => s.setDownloadSpeedLimit);
  const [piecesText, setPiecesText] = useState("");
  const [speedText, setSpeedText] = useState("");

  const commitPieces = useCallback(() => {
    const n = Number(piecesText);
    if (piecesText.trim() !== "" && Number.isFinite(n)) setPieces(n);
    setPiecesText("");
  }, [piecesText, setPieces]);
  const commitSpeed = useCallback(() => {
    const n = Number(speedText);
    if (speedText.trim() !== "" && Number.isFinite(n)) setSpeed(n);
    setSpeedText("");
  }, [speedText, setSpeed]);

  return (
    <View style={s.wrap}>
      <Text style={s.label}>Pieces (1–16, downloaded at the same time)</Text>
      <View style={s.row}>
        <Pressable testID="pieces-minus" onPress={() => setPieces(pieces - 1)} accessibilityRole="button" accessibilityLabel="Fewer pieces" style={s.step}>
          <Ionicons name="remove" size={20} color={Colors.accent} />
        </Pressable>
        <TextInput testID="pieces-input" value={piecesText !== "" ? piecesText : String(pieces)} onChangeText={setPiecesText} onBlur={commitPieces} onSubmitEditing={commitPieces} keyboardType="number-pad" accessibilityLabel="Number of pieces" style={s.num} />
        <Pressable testID="pieces-plus" onPress={() => setPieces(pieces + 1)} accessibilityRole="button" accessibilityLabel="More pieces" style={s.step}>
          <Ionicons name="add" size={20} color={Colors.accent} />
        </Pressable>
      </View>
      <View style={s.chips}>
        {PIECE_PRESETS.map((n) => (
          <Pressable key={n} testID={`pieces-preset-${n}`} onPress={() => setPieces(n)} accessibilityRole="button" accessibilityState={{ selected: pieces === n }} style={[s.chip, pieces === n && s.chipOn]}>
            <Text style={[s.chipText, pieces === n && s.chipTextOn]}>{n}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={s.label}>Speed limit</Text>
      <View style={s.chips}>
        {SPEED_PRESETS.map((p) => (
          <Pressable key={p.kbps} testID={`speed-preset-${p.kbps}`} onPress={() => setSpeed(p.kbps)} accessibilityRole="button" accessibilityState={{ selected: speed === p.kbps }} style={[s.chip, speed === p.kbps && s.chipOn]}>
            <Text style={[s.chipText, speed === p.kbps && s.chipTextOn]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.row}>
        <Text style={s.inline}>Custom (KB/s)</Text>
        <TextInput testID="speed-input" value={speedText !== "" ? speedText : speed > 0 ? String(speed) : ""} placeholder="Unlimited" placeholderTextColor={Colors.sub} onChangeText={setSpeedText} onBlur={commitSpeed} onSubmitEditing={commitSpeed} keyboardType="number-pad" accessibilityLabel="Speed limit in kilobytes per second" style={[s.num, { width: 120 }]} />
      </View>
      <Text style={s.hint}>{speed > 0 ? `Limited to ${speed >= 1024 ? `${+(speed / 1024).toFixed(2)} MB/s` : `${speed} KB/s`}.` : "No speed limit."} Saved to: {folderLocationLabel()}</Text>
    </View>
  );
}

/** Every download the built-in downloader has running or finished, with progress, pieces and speed. */
export function DownloadsList() {
  const jobs = useDownloads((st) => st.jobs);
  const [notice, setNotice] = useState<string | null>(null);
  const openFile = useCallback(async (uri: string, name: string) => {
    try {
      const msg = await saveOrShareDownload(uri, name);
      setNotice(msg || null);
    } catch (e) {
      console.warn("Open file failed", e);
      setNotice(e instanceof Error && e.message ? e.message : "Could not open or share the file.");
    }
  }, []);
  const confirmDelete = useCallback((id: string, name: string) => {
    const doDelete = () => {
      try {
        deleteDownload(id);
        setNotice(null);
      } catch (e) {
        console.warn("Delete failed", e);
        setNotice(e instanceof Error ? e.message : "Could not delete the file.");
      }
    };
    if (process.env.EXPO_OS === "web") return doDelete();
    Alert.alert("Delete file?", `${name} will be removed from this device.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: doDelete },
    ]);
  }, []);

  if (jobs.length === 0) return <Text style={s.hint} testID="downloads-empty">No downloads yet. Tap GET on an app and choose Built-in downloader.</Text>;
  return (
    <View style={{ gap: 10 }}>
      {notice ? <Text style={s.hint} testID="downloads-notice">{notice}</Text> : null}
      {jobs.slice(0, 8).map((j) => {
        const pct = j.total ? Math.min(1, j.received / j.total) : 0;
        const live = j.status === "downloading" || j.status === "starting";
        return (
          <View key={j.id} style={s.job} testID={`download-row-${j.status}`}>
            <Text style={s.jobName} numberOfLines={1}>{j.fileName}</Text>
            <View style={s.bar}><View style={[s.fill, { width: `${Math.round(pct * 100)}%` }]} /></View>
            <Text style={s.hint}>
              {j.status === "done" ? `Done · ${formatBytes(j.received)}${j.check === "sha256" ? " · SHA-256 OK" : j.check === "size" ? " · Size OK" : ""}`
                : j.status === "error" ? `Failed: ${j.error ?? "unknown error"}`
                  : j.status === "cancelled" ? "Cancelled"
                    : `${formatBytes(j.received)}${j.total ? ` of ${formatBytes(j.total)}` : ""} · ${formatBytes(j.speed)}/s · ${j.activePieces}/${j.pieces} pieces`}
            </Text>
            <View style={s.row}>
              {j.status === "done" && j.savedUri ? (
                <Pressable onPress={() => void openFile(j.savedUri ?? "", j.fileName)} accessibilityRole="button" style={s.link}><Text style={s.linkText}>{process.env.EXPO_OS === "web" ? "Open file" : "Open / Share"}</Text></Pressable>
              ) : null}
              {j.status === "done" ? (
                <Pressable testID="delete-download" onPress={() => confirmDelete(j.id, j.fileName)} accessibilityRole="button" accessibilityLabel={`Delete ${j.fileName}`} style={[s.link, s.delRow]}><Ionicons name="trash-outline" size={18} color={Colors.danger} /><Text style={[s.linkText, { color: Colors.danger }]}>Delete</Text></Pressable>
              ) : null}
              {live ? (
                <Pressable onPress={() => cancelDownload(j.id)} accessibilityRole="button" style={s.link}><Text style={[s.linkText, { color: Colors.danger }]}>Cancel</Text></Pressable>
              ) : (
                <>
                  {j.status !== "done" ? (
                    <Pressable
                      testID="retry-download"
                      onPress={() => retryDownload(j.id, () => {
                        const st = useAppStore.getState();
                        return { pieces: st.downloadPieces, speedLimitKbps: st.downloadSpeedLimitKbps };
                      })}
                      accessibilityRole="button"
                      accessibilityLabel={`Retry ${j.fileName}`}
                      style={s.link}
                    >
                      <Text style={s.linkText}>Retry</Text>
                    </Pressable>
                  ) : null}
                  <Pressable
                    onPress={() => {
                      if (j.status === "done") useDownloads.getState().remove(j.id);
                      else {
                        try { deleteDownload(j.id); } catch (e) { console.warn("Delete failed", e); }
                      }
                    }}
                    accessibilityRole="button"
                    style={s.link}
                  >
                    <Text style={s.linkText}>Dismiss</Text>
                  </Pressable>
                </>
              )}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { gap: 8 },
  label: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.text, paddingTop: 4 },
  inline: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { minHeight: 40, minWidth: 44, paddingHorizontal: 14, borderRadius: 20, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  chipOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  chipText: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.accent },
  chipTextOn: { color: "#fff" },
  step: { width: 44, height: 44, borderRadius: 10, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  num: { width: 64, minHeight: 44, textAlign: "center", borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, color: Colors.text, fontFamily: Fonts.regular, fontSize: 15 },
  hint: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub },
  job: { padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, gap: 6 },
  jobName: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  bar: { height: 6, borderRadius: 3, backgroundColor: Colors.border, overflow: "hidden" },
  fill: { height: 6, backgroundColor: Colors.accent },
  link: { minHeight: 44, justifyContent: "center", paddingRight: 12 },
  delRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  linkText: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.accent },
});
