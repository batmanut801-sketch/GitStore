import { StyleSheet, Text, View } from "react-native";
import { Fonts } from "@/constants/Typography";
import { fileTypeMeta } from "@/lib/file-types";
import type { FileType } from "@/store/types";

/** Small coloured pill naming a package kind: IPA, DEB or DYLIB. */
export function FileTypeBadge({ type }: { type: FileType }) {
  const m = fileTypeMeta(type);
  return (
    <View style={[styles.badge, { backgroundColor: m.tint }]} accessibilityLabel={`${m.label} file`}>
      <Text style={[styles.text, { color: m.color }]}>{m.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { alignSelf: "flex-start", borderRadius: 6, borderCurve: "continuous", paddingHorizontal: 7, paddingVertical: 2 },
  text: { fontFamily: Fonts.bold, fontSize: 11, letterSpacing: 0.4 },
});
