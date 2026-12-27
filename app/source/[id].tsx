import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SourceAppIcon } from "@/components/source-app-icon";
import { EmptyState } from "@/components/ui";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { timeAgo } from "@/lib/format";
import { useSourceStore } from "@/store/useSourceStore";

export default function SourceAppsScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const source = useSourceStore((s) => s.sources.find((x) => x.id === id));
  const back = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)/sources"));

  if (!source) {
    return (
      <View style={[styles.root, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
          <Ionicons name="chevron-back" size={26} color={Colors.accent} />
        </Pressable>
        <EmptyState icon="albums-outline" title="Source not found" message="This source is not in your list." actionLabel="Go Back" onAction={back} />
      </View>
    );
  }

  const count = source.apps.length;

  return (
    <View style={styles.root}>
      <View style={[styles.nav, { paddingTop: insets.top + 4 }]}>
        <Pressable onPress={back} accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} style={styles.navBtn}>
          <Ionicons name="chevron-back" size={26} color={Colors.accent} />
        </Pressable>
        <Text style={styles.navTitle} numberOfLines={1}>Sources</Text>
        <View style={styles.navBtn} />
      </View>
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32, gap: 12 }}>
        <View style={styles.hero}>
          <View style={styles.heroIcon}>
            <Ionicons name="albums" size={30} color={Colors.accent} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.title} numberOfLines={2}>{source.name}</Text>
            <Text style={styles.sub} numberOfLines={1}>{source.repo || source.owner}</Text>
            <Text style={styles.sub} numberOfLines={1}>
              {count} {count === 1 ? "app" : "apps"} · Updated {timeAgo(source.lastRefreshedAt)}
            </Text>
          </View>
        </View>

        {count === 0 ? (
          <EmptyState icon="cube-outline" title="No apps in this source" message="This source has no valid apps right now. Tap Refresh on the Sources tab to try again." />
        ) : (
          <View style={styles.list}>
            {source.apps.map((app) => {
              const latest = app.versions[0];
              return (
                <Pressable
                  key={app.id}
                  testID={`source-app-${app.id}`}
                  onPress={() => router.push({ pathname: "/source-app", params: { sourceId: source.id, appId: app.id } })}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${app.name}`}
                  style={({ pressed }) => [styles.appRow, pressed && { opacity: 0.7 }]}
                >
                  <SourceAppIcon iconURL={app.iconURL} name={app.name} size={60} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={styles.appName} numberOfLines={1}>{app.name}</Text>
                    {app.developerName ? <Text style={styles.sub} numberOfLines={1}>{app.developerName}</Text> : null}
                    <Text style={styles.meta} numberOfLines={1}>
                      {[app.category, latest ? `v${latest.version}` : ""].filter(Boolean).join(" · ")}
                    </Text>
                    {app.description ? <Text style={styles.desc} numberOfLines={2}>{app.description}</Text> : null}
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={Colors.sub} />
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  nav: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8 },
  navBtn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  navTitle: { fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text },
  back: { minWidth: 44, minHeight: 44, justifyContent: "center", paddingLeft: 8 },
  hero: { flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: SCREEN_PAD, paddingTop: 8 },
  heroIcon: { width: 64, height: 64, borderRadius: 18, backgroundColor: Colors.card, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  title: { fontFamily: Fonts.bold, fontSize: 26, color: Colors.text, letterSpacing: -0.3 },
  sub: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 18, color: Colors.sub },
  list: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", paddingHorizontal: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  appRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  appName: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
  meta: { fontFamily: Fonts.medium, fontSize: 12, color: Colors.accent, paddingTop: 2 },
  desc: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 18, color: Colors.sub, paddingTop: 2 },
});
