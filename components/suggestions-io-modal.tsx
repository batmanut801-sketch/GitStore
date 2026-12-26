import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as DocumentPicker from "expo-document-picker";
import { File } from "expo-file-system";
import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Colors, Radius } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { exportSuggestionsFile, getAllSuggestions, parseSuggestions, suggestionsToText } from "@/lib/suggested-searches-io";
import { useAppStore } from "@/store/useAppStore";
import { useResetOnOpen } from "@/lib/use-reset-on-open";

type Notice = { kind: "ok" | "error"; text: string };

const readPicked = async (asset: DocumentPicker.DocumentPickerAsset): Promise<string> => {
  if (asset.file) return asset.file.text();
  return new File(asset.uri).text();
};

/** Sheet to export suggested searches to .txt / clipboard and import them from .txt or pasted text. */
export function SuggestionsIoModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const importSuggestedSearches = useAppStore((s) => s.importSuggestedSearches);
  const [text, setText] = useState("");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);

  useResetOnOpen(visible, () => {
    setText("");
    setNotice(null);
    setBusy(false);
  });

  const exportFile = useCallback(async () => {
    setBusy(true);
    const res = await exportSuggestionsFile();
    setBusy(false);
    setNotice(res.ok ? { kind: "ok", text: `Exported ${res.count} search suggestions.` } : { kind: "error", text: res.error ?? "Export failed." });
  }, []);

  const copyText = useCallback(async () => {
    try {
      const items = getAllSuggestions();
      await Clipboard.setStringAsync(suggestionsToText(items));
      setNotice({ kind: "ok", text: `Copied ${items.length} search suggestions to the clipboard.` });
    } catch (e) {
      console.error("Copy failed", e);
      setNotice({ kind: "error", text: "Could not copy to the clipboard." });
    }
  }, []);

  const pickFile = useCallback(async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({ type: ["text/plain", "text/*"], copyToCacheDirectory: true });
      if (res.canceled || !res.assets[0]) return;
      setText(await readPicked(res.assets[0]));
      setNotice({ kind: "ok", text: `Loaded ${res.assets[0].name}. Choose Merge or Replace to import.` });
    } catch (e) {
      console.error("Reading file failed", e);
      setNotice({ kind: "error", text: "Could not read that file. Make sure it is a plain text (.txt) file, or paste the text instead." });
    }
  }, []);

  const pasteFromClipboard = useCallback(async () => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (!clip.trim()) {
        setNotice({ kind: "error", text: "The clipboard is empty." });
        return;
      }
      setText(clip);
      setNotice(null);
    } catch (e) {
      console.error("Paste failed", e);
      setNotice({ kind: "error", text: "Could not read the clipboard. Paste into the box manually." });
    }
  }, []);

  const runImport = useCallback(
    (mode: "merge" | "replace") => {
      const parsed = parseSuggestions(text);
      if (parsed.length === 0) {
        setNotice({ kind: "error", text: "No search queries found. Use one query per line, or separate them with commas." });
        return;
      }
      const added = importSuggestedSearches(parsed, mode);
      setNotice({ kind: "ok", text: `Imported ${added} suggestion${added === 1 ? "" : "s"}${added < parsed.length ? ` (${parsed.length - added} already listed or built in)` : ""}.` });
      setText("");
    },
    [text, importSuggestedSearches],
  );

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss" />
        <View style={[styles.wrap, { paddingBottom: insets.bottom + 16, paddingTop: insets.top + 16 }]} pointerEvents="box-none">
          <View style={styles.dialog}>
            <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.title}>Import / Export</Text>
              <Text style={styles.heading}>Export</Text>
              <View style={styles.row}>
                <ActionButton icon="share-outline" label="Export .txt" onPress={exportFile} disabled={busy} primary />
                <ActionButton icon="copy-outline" label="Copy Text" onPress={copyText} />
              </View>
              <Text style={styles.heading}>Import</Text>
              <View style={styles.row}>
                <ActionButton icon="document-text-outline" label="Import .txt" onPress={pickFile} />
                <ActionButton icon="clipboard-outline" label="Paste" onPress={pasteFromClipboard} />
              </View>
              <TextInput
                value={text}
                onChangeText={(t) => { setText(t); setNotice(null); }}
                placeholder={"Paste text here\nOne search per line, or comma-separated"}
                placeholderTextColor={Colors.sub}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="Suggestions text"
                style={styles.input}
              />
              <View style={styles.row}>
                <ActionButton icon="git-merge-outline" label="Merge" onPress={() => runImport("merge")} disabled={!text.trim()} primary />
                <ActionButton icon="swap-horizontal-outline" label="Replace All" onPress={() => runImport("replace")} disabled={!text.trim()} />
              </View>
              {notice ? (
                <Text style={[styles.notice, notice.kind === "error" && styles.noticeErr]} selectable>{notice.text}</Text>
              ) : null}
              <Pressable onPress={onClose} accessibilityRole="button" style={styles.done}>
                <Text style={styles.doneText}>Done</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ActionButton({ icon, label, onPress, primary, disabled }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={[styles.btn, primary && styles.btnPrimary, disabled && styles.disabled]}>
      <Ionicons name={icon} size={17} color={primary ? "#fff" : Colors.accent} />
      <Text style={[styles.btnText, primary && styles.btnTextPrimary]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: Colors.overlay },
  wrap: { flex: 1, justifyContent: "center", paddingHorizontal: 24 },
  dialog: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", maxHeight: "100%" },
  content: { padding: 18, gap: 10 },
  title: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  heading: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.sub, textTransform: "uppercase", marginTop: 4 },
  row: { flexDirection: "row", gap: 10 },
  btn: { flex: 1, minHeight: 46, borderRadius: 12, borderCurve: "continuous", flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", backgroundColor: Colors.bg, paddingHorizontal: 8 },
  btnPrimary: { backgroundColor: Colors.accent },
  btnText: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.accent },
  btnTextPrimary: { color: "#fff" },
  disabled: { opacity: 0.45 },
  input: { minHeight: 110, maxHeight: 200, borderRadius: 10, backgroundColor: Colors.bg, padding: 12, fontFamily: Fonts.regular, fontSize: 15, color: Colors.text, textAlignVertical: "top" },
  notice: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.green },
  noticeErr: { color: Colors.danger },
  done: { minHeight: 46, alignItems: "center", justifyContent: "center" },
  doneText: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
});
