import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { type ScanStats, scanHtmlForGitHubLinks } from "@/lib/html-export-import";
import { getAllCategories, useAppStore } from "@/store/useAppStore";
import { useResetOnOpen } from "@/lib/use-reset-on-open";

const readPickedFile = async (asset: DocumentPicker.DocumentPickerAsset): Promise<string> => {
  if (asset.file) return asset.file.text();
  return new File(asset.uri).text();
};

/** Modal that reads HTML (file or pasted source) and turns GitHub links into catalog cards. */
export function HtmlImportModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const customCategories = useAppStore((s) => s.customCategories);
  const choices = useMemo(() => getAllCategories(customCategories).filter((c) => c !== "All"), [customCategories]);
  const [html, setHtml] = useState("");
  const [fileName, setFileName] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<ScanStats | null>(null);

  useResetOnOpen(visible, () => {
    setHtml("");
    setFileName(null);
    setCategory(null);
    setError(null);
    setStats(null);
  });

  const pickFile = useCallback(async () => {
    setError(null);
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["text/html", "application/xhtml+xml", "text/plain"], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      const asset = res.assets[0];
      setHtml(await readPickedFile(asset));
      setFileName(asset.name);
      setStats(null);
    } catch (e) {
      console.warn("Reading HTML file failed", e);
      setError("Could not read that file. Try pasting the HTML source instead.");
    }
  }, []);

  const scan = useCallback(() => {
    if (!html.trim()) {
      setError("Select an HTML file or paste HTML source first.");
      return;
    }
    setError(null);
    setScanning(true);
    scanHtmlForGitHubLinks(html, category)
      .then((result) => {
        setStats(result);
        if (result.totalReposFound === 0 && result.restoredFromCatalog === 0) setError("No GitHub repository links were found in this HTML.");
      })
      .catch((e: unknown) => {
        console.warn("HTML scan failed", e);
        setError("Scanning failed. Check your connection and that the content is valid HTML.");
      })
      .finally(() => setScanning(false));
  }, [html, category]);

  const viewCatalog = useCallback(() => {
    onClose();
    router.push("/(tabs)");
  }, [onClose, router]);

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.root}>
        <View style={styles.header}>
          <Text style={styles.title} numberOfLines={1}>Import HTML & Scan for IPAs</Text>
          <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" style={styles.close}>
            <Text style={styles.closeText}>Close</Text>
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]} keyboardShouldPersistTaps="handled">
          <Pressable onPress={pickFile} accessibilityRole="button" style={styles.fileBtn}>
            <Ionicons name="document-attach-outline" size={20} color={Colors.accent} />
            <Text style={styles.fileText} numberOfLines={1}>{fileName ? fileName : "Select HTML File"}</Text>
          </Pressable>
          <Text style={styles.label}>Or paste HTML source</Text>
          <TextInput
            value={html}
            onChangeText={(t) => { setHtml(t); setError(null); setStats(null); if (fileName) setFileName(null); }}
            placeholder="Paste a saved web page, bookmark export or GitHub search page source…"
            placeholderTextColor={Colors.sub}
            multiline
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="HTML source"
            style={styles.area}
          />
          <Text style={styles.label}>Target Category</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={styles.chipRow} keyboardShouldPersistTaps="handled">
            <Pressable onPress={() => setCategory(null)} accessibilityRole="button" accessibilityState={{ selected: category === null }} style={[styles.chip, category === null && styles.chipOn]}>
              <Text style={[styles.chipText, category === null && styles.chipTextOn]}>Auto-detect</Text>
            </Pressable>
            {choices.map((c) => (
              <Pressable key={c} onPress={() => setCategory(c)} accessibilityRole="button" accessibilityState={{ selected: category === c }} style={[styles.chip, category === c && styles.chipOn]}>
                <Text style={[styles.chipText, category === c && styles.chipTextOn]}>{c}</Text>
              </Pressable>
            ))}
          </ScrollView>
          <Pressable onPress={scan} disabled={scanning} accessibilityRole="button" style={[styles.primary, scanning && { opacity: 0.6 }]}>
            {scanning ? <ActivityIndicator color="#fff" /> : <Ionicons name="scan" size={18} color="#fff" />}
            <Text style={styles.primaryText}>{scanning ? "Scanning…" : "Scan HTML for GitHub Links"}</Text>
          </Pressable>
          {error ? <Text style={styles.err} selectable>{error}</Text> : null}
          {stats && (stats.totalReposFound > 0 || stats.restoredFromCatalog > 0) ? (
            <View style={styles.result}>
              <Text style={styles.resultTitle}>Scan Complete</Text>
              <Text style={styles.line} selectable>Found {stats.totalReposFound} GitHub Repositor{stats.totalReposFound === 1 ? "y" : "ies"}</Text>
              <Text style={styles.line} selectable>{stats.ipaLinksFound} Direct .IPA Download{stats.ipaLinksFound === 1 ? "" : "s"}</Text>
              {stats.restoredFromCatalog > 0 ? <Text style={styles.line} selectable>{stats.restoredFromCatalog} card{stats.restoredFromCatalog === 1 ? "" : "s"} restored from exported catalog</Text> : null}
              {stats.skippedCount > 0 ? <Text style={styles.line} selectable>{stats.skippedCount} skipped: no .ipa release or unknown file size</Text> : null}
              <Text style={[styles.line, styles.strong]} selectable>{stats.newCardsAdded} New Card{stats.newCardsAdded === 1 ? "" : "s"} Added to Catalog</Text>
              {stats.apps.slice(0, 30).map((a) => (
                <View key={a.id} style={styles.item}>
                  <Ionicons name="checkmark-circle" size={16} color={Colors.green} />
                  <Text style={styles.itemText} numberOfLines={1}>{a.repo}</Text>
                </View>
              ))}
              {stats.apps.length > 30 ? <Text style={styles.sub}>…and {stats.apps.length - 30} more</Text> : null}
              <Pressable onPress={viewCatalog} accessibilityRole="button" style={[styles.primary, { marginTop: 8 }]}>
                <Text style={styles.primaryText}>View in Catalog</Text>
              </Pressable>
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingHorizontal: SCREEN_PAD, paddingTop: 16, paddingBottom: 8 },
  title: { flex: 1, fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  close: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4 },
  closeText: { fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.accent },
  body: { padding: SCREEN_PAD, gap: 12 },
  fileBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, borderRadius: 12, backgroundColor: Colors.card, borderWidth: 1, borderColor: Colors.accent, paddingHorizontal: 12 },
  fileText: { flexShrink: 1, fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.accent },
  label: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  area: { minHeight: 160, maxHeight: 260, borderRadius: 12, backgroundColor: Colors.card, padding: 12, fontFamily: Fonts.regular, fontSize: 14, color: Colors.text, textAlignVertical: "top" },
  chipRow: { gap: 8, paddingRight: 8 },
  chip: { minHeight: 36, paddingHorizontal: 14, borderRadius: Radius.pill, backgroundColor: Colors.card, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  chipOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  chipText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.text },
  chipTextOn: { color: "#fff" },
  primary: { minHeight: 48, borderRadius: 12, backgroundColor: Colors.accent, flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
  err: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.danger },
  result: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 14, gap: 6 },
  resultTitle: { fontFamily: Fonts.bold, fontSize: 18, color: Colors.text },
  line: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  strong: { fontFamily: Fonts.bold, color: Colors.green },
  item: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28 },
  itemText: { flex: 1, fontFamily: Fonts.regular, fontSize: 14, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
});
