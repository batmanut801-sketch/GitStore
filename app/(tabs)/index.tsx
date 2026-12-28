import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSideload } from "@/components/sideload-sheet";
import { FileTypeBadge } from "@/components/file-type-badge";
import { releaseFileType } from "@/lib/file-types";
import { AppIcon, AppRow, ErrorBanner, GetButton, MetaRow } from "@/components/ui";
import { Colors, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { logGithubError } from "@/lib/github";
import { formatCount, formatNumber, headerDate } from "@/lib/format";
import { isValidIpaRecord } from "@/lib/ipa-validation";
import { useCatalog } from "@/lib/hooks";
import { useAppStore } from "@/store/useAppStore";
import { refreshAllSources, refreshStaleSources, useSourceStore } from "@/store/useSourceStore";

const deltaArt = require("@/assets/design/delta-emulator-retro-game-art-0e75ee0c.jpg");
const provArt = require("@/assets/design/provenance-emulator-controller-art-e2e2a864.jpg");

export default function TodayScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const openSideload = useSideload();
  const catalog = useCatalog();
  const refreshIndex = useAppStore((s) => s.refreshIndex);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Refresh old sources when the app opens, after saved data is ready.
  useEffect(() => {
    const run = () => void refreshStaleSources().catch((e) => console.warn("Auto source refresh failed", e));
    if (useSourceStore.persist.hasHydrated()) {
      run();
      return;
    }
    return useSourceStore.persist.onFinishHydration(() => run());
  }, []);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    setError(null);
    try {
      await Promise.all([refreshIndex(), refreshAllSources()]);
    } catch (e) {
      logGithubError("Refresh failed", e);
      setError(e instanceof Error ? e.message : "Could not refresh from GitHub.");
    } finally {
      setRefreshing(false);
    }
  }, [refreshIndex]);

  const open = useCallback((id: string) => router.push({ pathname: "/app/[id]", params: { id } }), [router]);

  const hero = catalog.find((c) => c.app.id === "rileytestut-delta") ?? catalog[0];
  const byStars = useMemo(
    () => catalog.filter((c) => isValidIpaRecord(c.release ? [c.release] : [])).sort((a, b) => b.app.stars - a.app.stars),
    [catalog],
  );
  const utilities = useMemo(
    () => byStars.filter((c) => c.app.category === "Utilities" && c.app.id !== hero?.app.id).slice(0, 4),
    [byStars, hero],
  );
  const topStarred = useMemo(() => byStars.filter((c) => c.app.id !== hero?.app.id).slice(0, 5), [byStars, hero]);
  const spot = catalog.find((c) => c.app.id === "provenance-emu-provenance") ?? catalog.find((c) => c.app.category === "Emulators" && c.app.id !== hero?.app.id);

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={{ paddingTop: 8, paddingBottom: insets.bottom + 100, gap: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      <View style={styles.header}>
        <View style={{ flex: 1 }}>
          <Text style={styles.date}>{headerDate()}</Text>
          <Text style={styles.title} accessibilityRole="header">Today</Text>
        </View>
        <View style={styles.badge}>
          <View style={styles.dot} />
          <Text style={styles.badgeText}>{formatNumber(catalog.length)} Files Indexed</Text>
        </View>
      </View>
      {error ? <ErrorBanner message={error} onRetry={onRefresh} /> : null}

      {hero?.release ? (
        <View style={styles.hero}>
          <LinearGradient colors={["#16161C", "#242432", "#1B1B3A"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
          <Image source={deltaArt} contentFit="cover" style={styles.heroArt} />
          <LinearGradient colors={["rgba(22,22,28,0.1)", "rgba(22,22,28,0.95)"]} style={styles.heroArt} />
          <View style={styles.heroBody}>
            <Text style={styles.heroKicker}>APP OF THE DAY</Text>
            <View style={styles.heroRow}>
              <Pressable accessibilityRole="button" accessibilityLabel={`Open ${hero.app.displayName}`} onPress={() => open(hero.app.id)} style={styles.heroOpen}>
                <AppIcon app={hero.app} size={56} />
                <View style={styles.heroText}>
                  <Text style={styles.heroName} numberOfLines={1}>{hero.app.displayName}</Text>
                  <Text style={styles.heroTag} numberOfLines={2}>{hero.app.tagline}</Text>
                  <Text style={styles.heroRepo} numberOfLines={1}>{hero.app.repo}  •  {hero.app.category}</Text>
                </View>
              </Pressable>
              <View style={styles.heroGet}>
                <GetButton light onPress={() => openSideload(hero.app.id)} a11y={`Get ${hero.app.displayName}`} />
              </View>
            </View>
            <MetaRow app={hero.app} size={hero.release.fileSizeFormatted} version={hero.release.versionTag} fileType={releaseFileType(hero.release)} dark />
          </View>
        </View>
      ) : null}

      {utilities.length > 0 ? (
        <View style={styles.listCard}>
          <Text style={styles.listKicker}>TOP OPEN-SOURCE UTILITIES</Text>
          {utilities.map((u, i) => (
            <AppRow
              key={u.app.id}
              app={u.app}
              size={u.release?.fileSizeFormatted}
              version={u.release?.versionTag}
              fileType={u.release ? releaseFileType(u.release) : undefined}
              divider={i < utilities.length - 1}
              onGetApp={openSideload}
            />
          ))}
        </View>
      ) : null}

      {topStarred.length > 0 ? (
        <View style={styles.listCard}>
          <Text style={styles.listKicker}>TOP STARRED RELEASES</Text>
          {topStarred.map((u, i) => (
            <AppRow
              key={u.app.id}
              app={u.app}
              size={u.release?.fileSizeFormatted}
              version={u.release?.versionTag}
              fileType={u.release ? releaseFileType(u.release) : undefined}
              divider={i < topStarred.length - 1}
              onGetApp={openSideload}
            />
          ))}
        </View>
      ) : null}

      {spot ? (
        <View style={styles.spot}>
          <Image source={provArt} contentFit="cover" style={StyleSheet.absoluteFill} />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(5,10,40,0.35)" }]} />
          <Pressable accessibilityRole="button" accessibilityLabel={`Open ${spot.app.displayName}`} onPress={() => open(spot.app.id)}>
          <Text style={styles.spotKicker}>SPOTLIGHT ON EMULATION</Text>
          <View style={styles.spotRow}>
            <AppIcon app={spot.app} size={72} />
            <View style={{ flex: 1 }}>
              <Text style={styles.spotName}>{spot.app.name}</Text>
              {spot.release ? <View style={{ marginVertical: 4 }}><FileTypeBadge type={releaseFileType(spot.release)} onDark /></View> : null}
              <Text style={styles.spotDesc} numberOfLines={2}>{spot.app.tagline}.</Text>
            </View>
          </View>
          </Pressable>
          <View style={styles.spotGet}>
            <GetButton light onPress={() => openSideload(spot.app.id)} a11y={`Get ${spot.app.displayName}`} />
          </View>
        </View>
      ) : null}

      {!hero ? (
        <View style={styles.empty}>
          <Ionicons name="cloud-offline-outline" size={40} color={Colors.sub} />
          <Text style={styles.emptyText}>Nothing indexed yet. Run a scan in the Scanner tab.</Text>
        </View>
      ) : (
        <Text style={styles.foot}>Top starred: {byStars[0] ? `${byStars[0].app.name} · ${formatCount(byStars[0].app.stars)} ★` : ""}</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  header: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: SCREEN_PAD, gap: 8 },
  date: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.sub },
  title: { fontFamily: Fonts.bold, fontSize: 40, color: Colors.text, letterSpacing: -0.5 },
  badge: { flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: "rgba(48, 209, 88, 0.16)", borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, marginBottom: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: Colors.green },
  badgeText: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.green },
  hero: { marginHorizontal: SCREEN_PAD, borderRadius: 18, borderCurve: "continuous", overflow: "hidden", boxShadow: "0 6px 18px rgba(10,132,255,0.18)" },
  heroBody: { padding: 14, gap: 10 },
  heroArt: { position: "absolute", left: 0, right: 0, top: 0, height: 100 },
  heroKicker: { fontFamily: Fonts.bold, fontSize: 12, color: "rgba(255,255,255,0.9)", letterSpacing: 0.4 },
  heroRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 36 },
  heroOpen: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 12 },
  heroText: { flex: 1, minWidth: 0, gap: 2 },
  heroTag: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 17, color: "rgba(255,255,255,0.85)" },
  heroName: { fontFamily: Fonts.bold, fontSize: 20, lineHeight: 25, color: "#fff" },
  heroRepo: { fontFamily: Fonts.regular, fontSize: 12, color: "rgba(255,255,255,0.7)" },
  heroGet: { alignSelf: "center" },
  listCard: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: 16, borderCurve: "continuous", paddingHorizontal: 14, paddingTop: 14, paddingBottom: 4 },
  listKicker: { fontFamily: Fonts.bold, fontSize: 13, color: Colors.sub, marginBottom: 2 },
  spot: { marginHorizontal: SCREEN_PAD, borderRadius: 16, borderCurve: "continuous", overflow: "hidden", backgroundColor: "#16161C", padding: 14, minHeight: 112 },
  spotKicker: { fontFamily: Fonts.semiBold, fontSize: 12, color: "rgba(255,255,255,0.9)" },
  spotRow: { flexDirection: "row", alignItems: "center", gap: 12, marginTop: 8, paddingRight: 90 },
  spotName: { fontFamily: Fonts.bold, fontSize: 20, color: "#fff" },
  spotDesc: { fontFamily: Fonts.regular, fontSize: 14, color: "rgba(255,255,255,0.9)", marginTop: 2 },
  spotGet: { position: "absolute", right: 14, bottom: 12 },
  empty: { alignItems: "center", gap: 8, padding: 32 },
  emptyText: { fontFamily: Fonts.regular, fontSize: 15, color: Colors.sub, textAlign: "center" },
  foot: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub, textAlign: "center" },
});
