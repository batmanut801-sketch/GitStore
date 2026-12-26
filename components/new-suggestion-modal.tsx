import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Colors, Radius } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { useAppStore } from "@/store/useAppStore";
import { useResetOnOpen } from "@/lib/use-reset-on-open";

/** Dialog that asks for a keyword and saves it as a suggested search. */
export function NewSuggestionModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const addSuggestedSearch = useAppStore((s) => s.addSuggestedSearch);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useResetOnOpen(visible, () => {
    setText("");
    setError(null);
  });

  const save = useCallback(() => {
    if (!addSuggestedSearch(text)) {
      setError("Enter a search keyword.");
      return;
    }
    onClose();
  }, [addSuggestedSearch, text, onClose]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss" />
        <View style={[styles.wrap, { paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
          <View style={styles.dialog}>
            <Text style={styles.title}>New Suggestion</Text>
            <Text style={styles.sub}>For example “pokemon”, “jailbreak” or “psp”.</Text>
            <TextInput
              value={text}
              onChangeText={(t) => { setText(t); setError(null); }}
              placeholder="Search keyword"
              placeholderTextColor={Colors.sub}
              maxLength={32}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={save}
              accessibilityLabel="Search keyword"
              style={styles.input}
            />
            {error ? <Text style={styles.err} selectable>{error}</Text> : null}
            <View style={styles.actions}>
              <Pressable onPress={onClose} accessibilityRole="button" style={[styles.btn, styles.cancel]}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <Pressable onPress={save} accessibilityRole="button" style={[styles.btn, styles.save]}><Text style={styles.saveText}>Add</Text></Pressable>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end", backgroundColor: Colors.overlay },
  wrap: { flex: 1, justifyContent: "center", paddingHorizontal: 24 },
  dialog: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 18, gap: 10 },
  title: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub },
  input: { minHeight: 44, borderRadius: 10, backgroundColor: Colors.bg, paddingHorizontal: 12, fontFamily: Fonts.regular, fontSize: 16, color: Colors.text },
  err: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.danger },
  actions: { flexDirection: "row", gap: 10 },
  btn: { flex: 1, minHeight: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  cancel: { backgroundColor: Colors.bg },
  cancelText: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
  save: { backgroundColor: Colors.accent },
  saveText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
});
