import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useState } from "react";
import { Colors, Radius } from "@/constants/theme";

/** Icon for a source app: uses iconURL, or a neutral placeholder when it is missing or fails to load. */
export function SourceAppIcon({ iconURL, name, size = 60 }: { iconURL?: string; name: string; size?: number }) {
  const [failedUrl, setFailedUrl] = useState("");
  const radius = size >= 100 ? Radius.hero : Math.round(size * 0.233);
  if (iconURL && iconURL !== failedUrl) {
    return (
      <Image
        source={{ uri: iconURL }}
        onError={() => setFailedUrl(iconURL)}
        contentFit="cover"
        accessibilityLabel={`${name} icon`}
        style={{ width: size, height: size, borderRadius: radius, backgroundColor: Colors.card }}
      />
    );
  }
  return (
    <LinearGradient
      colors={["#3A3A3C", "#1C1C1E"]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ width: size, height: size, borderRadius: radius, alignItems: "center", justifyContent: "center", borderCurve: "continuous" }}
    >
      <Ionicons name="cube-outline" size={size * 0.48} color={Colors.sub} />
    </LinearGradient>
  );
}
