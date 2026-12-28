import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { fileTypeMeta } from "@/lib/file-types";
import { useAppStore } from "@/store/useAppStore";
import { Ionicons } from "@expo/vector-icons";
import { useCallback, useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";

const SUGGESTED = ["ipa", "deb", "dylib", "tipa"];

export function FileTypeManager() {
  const fileTypes = useAppStore((s) => s.fileTypes);
  const addFileType = useAppStore((s) => s.addFileType);
  const removeFileType = useAppStore((s) => s.removeFileType);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = useCallback(
    (raw: string) => {
      const err = addFileType(raw);
      setError(err);
      if (!err) setValue("");
    },
    [addFileType],
  );
  const submit = useCallback(() => add(value), [add, value]);
  const quick = useMemo(() => SUGGESTED.filter((t) => !fileTypes.includes(t)), [fileTypes]);
  const selectAll = useCallback(() => {
    for (const t of quick) add(t);
  }, [quick, add]);
  const removeAll = useCallback(() => {
    for (const t of fileTypes) removeFileType(t);
  }, [fileTypes, removeFileType]);

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>File types to scan</Text>
      <View style={styles.chips}>
        {fileTypes.length === 0 ? <Text style={styles.hint}>No file types selected. Add one to scan.</Text> : null}
        {fileTypes.map((t) => (
          <View key={t} style={styles.tag}>
            <Text style={styles.tagText}>{fileTypeMeta(t).ext}</Text>
            <Pressable testID={`remove-type-${t}`} onPress={() => removeFileType(t)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${fileTypeMeta(t).ext} file type`}>
              <Ionicons name="close-circle" size={20} color={Colors.sub} />
            </Pressable>
          </View>
        ))}
      </View>
      <View style={styles.bulkRow}>
        <Pressable
          testID="select-all-types"
          onPress={selectAll}
          disabled={quick.length === 0}
          accessibilityRole="button"
          accessibilityLabel="Select all suggested file types"
          accessibilityState={{ disabled: quick.length === 0 }}
          style={[styles.bulkBtn, quick.length === 0 && styles.bulkDisabled]}
        >
          <Ionicons name="checkmark-done" size={15} color={Colors.accent} />
          <Text style={styles.bulkText}>Select All</Text>
        </Pressable>
        <Pressable
          testID="remove-all-types"
          onPress={removeAll}
          disabled={fileTypes.length === 0}
          accessibilityRole="button"
          accessibilityLabel="Remove all file types"
          accessibilityState={{ disabled: fileTypes.length === 0 }}
          style={[styles.bulkBtn, fileTypes.length === 0 && styles.bulkDisabled]}
        >
          <Ionicons name="trash-outline" size={15} color={Colors.danger} />
          <Text style={[styles.bulkText, { color: Colors.danger }]}>Remove All</Text>
        </Pressable>
      </View>
      {quick.length > 0 ? (
        <View style={styles.chips}>
          {quick.map((t) => (
            <Pressable key={t} testID={`quick-add-${t}`} onPress={() => add(t)} accessibilityRole="button" accessibilityLabel={`Add .${t}`} style={styles.quick}>
              <Ionicons name="add" size={14} color={Colors.accent} />
              <Text style={styles.quickText}>.{t}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      <View style={styles.row}>
        <TextInput
          testID="add-type-input"
          value={value}
          onChangeText={(t) => {
            setValue(t);
            setError(null);
          }}
          onSubmitEditing={submit}
          placeholder="Custom file type, e.g. zip"
          placeholderTextColor={Colors.sub}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          accessibilityLabel="New file type"
          style={styles.input}
        />
        <Pressable testID="add-type-button" onPress={submit} accessibilityRole="button" accessibilityLabel="Add file type" style={styles.addBtn}>
          <Text style={styles.addText}>Add</Text>
        </Pressable>
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: SCREEN_PAD, gap: 8 },
  label: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.sub },
  hint: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  tag: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  tagText: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  quick: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 32, paddingHorizontal: 10, borderRadius: Radius.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.accent },
  quickText: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.accent },
  bulkRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  bulkBtn: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 34, paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  bulkDisabled: { opacity: 0.4 },
  bulkText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.accent },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: { flex: 1, minWidth: 0, minHeight: 44, borderRadius: Radius.pill, backgroundColor: Colors.card, paddingHorizontal: 16, color: Colors.text, fontFamily: Fonts.regular, fontSize: 15 },
  addBtn: { minHeight: 44, minWidth: 64, paddingHorizontal: 16, borderRadius: Radius.pill, backgroundColor: Colors.accent, alignItems: "center", justifyContent: "center" },
  addText: { fontFamily: Fonts.bold, fontSize: 15, color: "#fff" },
  error: { fontFamily: Fonts.regular, fontSize: 13, color: "#FF453A" },
});
