import { useCallback, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Colors, Radius } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { getAllTopics, useAppStore } from "@/store/useAppStore";
import { useResetOnOpen } from "@/lib/use-reset-on-open";

const EXAMPLES = ["manga", "anime", "emulator", "gameboy", "jailbreak"];

/** Dialog that adds a GitHub topic to the monitored list. */
export function NewTopicModal({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const addCustomTopic = useAppStore((s) => s.addCustomTopic);
  const custom = useAppStore((s) => s.customTopics);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);

  useResetOnOpen(visible, () => {
    setText("");
    setError(null);
  });

  const add = useCallback(
    (value: string) => {
      if (!addCustomTopic(value)) {
        setError("Enter a topic using letters, numbers or hyphens.");
        return;
      }
      onClose();
    },
    [addCustomTopic, onClose],
  );

  const examples = EXAMPLES.filter((e) => !getAllTopics(custom).includes(e));

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Dismiss" />
        <View style={[styles.wrap, { paddingBottom: insets.bottom + 16 }]} pointerEvents="box-none">
          <View style={styles.dialog}>
            <Text style={styles.title}>Add Topic</Text>
            <Text style={styles.sub}>Any GitHub topic. Deep scans will search topic:your-topic.</Text>
            <TextInput
              value={text}
              onChangeText={(t) => { setText(t); setError(null); }}
              placeholder="e.g. manga"
              placeholderTextColor={Colors.tertiary}
              maxLength={50}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={() => add(text)}
              accessibilityLabel="GitHub topic"
              style={styles.input}
            />
            {error ? <Text style={styles.err} selectable>{error}</Text> : null}
            {examples.length > 0 ? (
              <View style={styles.examples}>
                {examples.map((e) => (
                  <Pressable key={e} onPress={() => add(e)} accessibilityRole="button" accessibilityLabel={`Add ${e}`} style={styles.example}>
                    <Text style={styles.exampleText}>{e}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            <View style={styles.actions}>
              <Pressable onPress={onClose} accessibilityRole="button" style={[styles.btn, styles.cancel]}><Text style={styles.cancelText}>Cancel</Text></Pressable>
              <Pressable onPress={() => add(text)} accessibilityRole="button" style={[styles.btn, styles.save]}><Text style={styles.saveText}>Add</Text></Pressable>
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
  dialog: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", borderWidth: 1, borderColor: Colors.border, padding: 18, gap: 10 },
  title: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub },
  input: { minHeight: 44, borderRadius: 10, backgroundColor: Colors.input, paddingHorizontal: 12, fontFamily: Fonts.regular, fontSize: 16, color: Colors.text },
  err: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.danger },
  examples: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  example: { minHeight: 36, paddingHorizontal: 14, borderRadius: Radius.pill, backgroundColor: Colors.chip, justifyContent: "center" },
  exampleText: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.accent },
  actions: { flexDirection: "row", gap: 10 },
  btn: { flex: 1, minHeight: 46, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  cancel: { backgroundColor: Colors.input },
  cancelText: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
  save: { backgroundColor: Colors.accent },
  saveText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
});
