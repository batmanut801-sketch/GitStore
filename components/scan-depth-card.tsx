import { memo, useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Card } from "@/components/ui";
import { Colors } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { DEPTH_LIMITS, DEPTH_PRESETS, type ScanDepth } from "@/lib/scan-depth";
import { useAppStore } from "@/store/useAppStore";

type Field = keyof ScanDepth;
const FIELDS: { key: Field; label: string; hint: string }[] = [
  { key: "topics", label: "Topics", hint: `1–${DEPTH_LIMITS.topics.max}` },
  { key: "pagesPerTopic", label: "Pages per topic", hint: `1–${DEPTH_LIMITS.pagesPerTopic.max} · 30 repos each` },
  { key: "releasesPerRepo", label: "Releases per repo", hint: `${DEPTH_LIMITS.releasesPerRepo.min}–${DEPTH_LIMITS.releasesPerRepo.max}` },
];

const DepthInput = memo(function DepthInput({ field, value }: { field: Field; value: number }) {
  const setScanDepth = useAppStore((s) => s.setScanDepth);
  const [text, setText] = useState<string | null>(null);
  const commit = useCallback(() => {
    const n = Number.parseInt(text ?? "", 10);
    if (Number.isFinite(n)) setScanDepth({ [field]: n });
    setText(null);
  }, [text, field, setScanDepth]);
  return (
    <TextInput
      testID={`depth-${field}`}
      value={text ?? String(value)}
      onChangeText={(t) => setText(t.replace(/[^0-9]/g, "").slice(0, 3))}
      onFocus={() => setText(String(value))}
      onBlur={commit}
      onSubmitEditing={commit}
      keyboardType="number-pad"
      accessibilityLabel={FIELDS.find((f) => f.key === field)?.label}
      style={styles.input}
    />
  );
});

/** How deep Deep Scan reads GitHub: presets plus editable topics, pages and releases. */
export const ScanDepthCard = memo(function ScanDepthCard() {
  const preset = useAppStore((s) => s.depthPreset);
  const depth = useAppStore((s) => s.scanDepth);
  const setDepthPreset = useAppStore((s) => s.setDepthPreset);
  return (
    <Card>
      <Text style={styles.title}>Scan Depth</Text>
      <View style={styles.presets}>
        {DEPTH_PRESETS.map((p) => (
          <Pressable key={p.id} testID={`depth-preset-${p.id}`} onPress={() => setDepthPreset(p.id)} accessibilityRole="button" accessibilityState={{ selected: preset === p.id }} style={[styles.chip, preset === p.id && styles.chipOn]}>
            <Text style={[styles.chipText, preset === p.id && { color: "#fff" }]}>{p.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.sub} testID="depth-summary">
        {preset === "custom" ? "Custom" : DEPTH_PRESETS.find((p) => p.id === preset)?.label}: {depth.topics} topics · {depth.pagesPerTopic} pages · {depth.releasesPerRepo} releases per repo
      </Text>
      {FIELDS.map((f) => (
        <View key={f.key} style={styles.row}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.label}>{f.label}</Text>
            <Text style={styles.sub}>{f.hint}</Text>
          </View>
          <DepthInput field={f.key} value={depth[f.key]} />
        </View>
      ))}
      <Text style={styles.sub}>Deeper scans find more apps, including files only linked in release notes or in older and pre-releases, but use more of GitHub&apos;s request limit.</Text>
    </Card>
  );
});

const styles = StyleSheet.create({
  title: { fontFamily: Fonts.bold, fontSize: 18, color: Colors.text },
  presets: { flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 8 },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  chipText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.accent },
  row: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52 },
  label: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.text },
  sub: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub, paddingTop: 2 },
  input: { width: 72, minHeight: 44, borderRadius: 10, backgroundColor: Colors.bg, textAlign: "center", color: Colors.text, fontFamily: Fonts.semiBold, fontSize: 16 },
});
