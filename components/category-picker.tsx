import { Ionicons } from "@expo/vector-icons";
import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Colors, Radius } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { getAllCategories, useAppStore } from "@/store/useAppStore";
import { useResetOnOpen } from "@/lib/use-reset-on-open";

/** Modal that asks for a new category name and saves it. */
export function NewCategoryModal({ visible, onClose, onCreated }: { visible: boolean; onClose: () => void; onCreated: (name: string) => void }) {
  const insets = useSafeAreaInsets();
  const addCustomCategory = useAppStore((s) => s.addCustomCategory);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);

  useResetOnOpen(visible, () => {
    setName("");
    setError(null);
  });

  const save = useCallback(() => {
    const saved = addCustomCategory(name);
    if (!saved) {
      setError("Enter a category name that isn't \"All\".");
      return;
    }
    onCreated(saved);
  }, [addCustomCategory, name, onCreated]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss" />
        <View style={[styles.dialogWrap, { paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
          <View style={styles.dialog}>
            <Text style={styles.title}>New Category</Text>
            <Text style={styles.sub}>For example “Comic Readers” or “Beta Tools”.</Text>
            <TextInput
              value={name}
              onChangeText={(t) => { setName(t); setError(null); }}
              placeholder="Category name"
              placeholderTextColor={Colors.sub}
              maxLength={32}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={save}
              accessibilityLabel="Category name"
              style={styles.input}
            />
            {error ? <Text style={styles.err} selectable>{error}</Text> : null}
            <View style={styles.actions}>
              <Pressable onPress={onClose} accessibilityRole="button" style={[styles.btn, styles.cancel]}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <Pressable onPress={save} accessibilityRole="button" style={[styles.btn, styles.save]}><Text style={styles.saveText}>Save</Text></Pressable>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/** Bottom sheet listing every category (built-in and custom) plus a "New Category" action. */
export function CategorySheet({ visible, current, onClose, onPick }: { visible: boolean; current: string; onClose: () => void; onPick: (category: string) => void }) {
  const insets = useSafeAreaInsets();
  const custom = useAppStore((s) => s.customCategories);
  const [creating, setCreating] = useState(false);
  const all = getAllCategories(custom).filter((c) => c !== "All");

  return (
    <>
      <Modal visible={visible && !creating} transparent animationType="slide" onRequestClose={onClose}>
        <View style={styles.fill}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss" />
          <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
            <Text style={styles.title}>Choose Category</Text>
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {all.map((c) => (
                <Pressable key={c} onPress={() => onPick(c)} accessibilityRole="button" accessibilityState={{ selected: c === current }} style={styles.row}>
                  <Text style={styles.rowText}>{c}</Text>
                  {c === current ? <Ionicons name="checkmark" size={20} color={Colors.accent} /> : null}
                </Pressable>
              ))}
            </ScrollView>
            <Pressable onPress={() => setCreating(true)} accessibilityRole="button" style={[styles.btn, styles.save]}>
              <Text style={styles.saveText}>+ New Category</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
      <NewCategoryModal
        visible={visible && creating}
        onClose={() => setCreating(false)}
        onCreated={(name) => {
          setCreating(false);
          onPick(name);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end", backgroundColor: Colors.overlay },
  dialogWrap: { flex: 1, justifyContent: "center", paddingHorizontal: 24 },
  dialog: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 18, gap: 10 },
  sheet: { backgroundColor: Colors.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, gap: 10, maxHeight: "75%" },
  list: { flexGrow: 0 },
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
  row: { minHeight: 46, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  rowText: { fontFamily: Fonts.medium, fontSize: 16, color: Colors.text },
});
