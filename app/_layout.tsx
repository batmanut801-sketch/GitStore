import { useFonts } from "expo-font";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SideloadProvider } from "@/components/sideload-sheet";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts, FontMap } from "@/constants/Typography";
import { addLog } from "@/lib/activity-log";

SplashScreen.preventAutoHideAsync();

/** Shown instead of closing the app when a screen throws an error. */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  useEffect(() => {
    addLog("error", `App error: ${error.message || "unknown error"}`);
  }, [error]);
  return (
    <View style={styles.crash}>
      <Text style={styles.crashTitle}>GitStore hit an error</Text>
      <Text style={styles.crashText} selectable>{error.message || "Unknown error"}</Text>
      <Pressable onPress={() => void retry()} accessibilityRole="button" style={styles.crashButton}>
        <Text style={styles.crashButtonText}>Try Again</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  crash: { flex: 1, backgroundColor: Colors.bg, alignItems: "center", justifyContent: "center", gap: 12, padding: SCREEN_PAD * 2 },
  crashTitle: { fontFamily: Fonts.bold, fontSize: 22, color: Colors.text },
  crashText: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub, textAlign: "center" },
  crashButton: { minHeight: 44, justifyContent: "center", paddingHorizontal: 20, borderRadius: Radius.pill, backgroundColor: Colors.accent },
  crashButtonText: { fontFamily: Fonts.semiBold, fontSize: 15, color: "#fff" },
});

export default function RootLayout() {
  const [loaded, error] = useFonts(FontMap);

  useEffect(() => {
    addLog("info", "GitStore started.");
  }, []);

  useEffect(() => {
    if (loaded || error) SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: Colors.bg }}>
      <SafeAreaProvider>
        <SideloadProvider>
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: Colors.bg } }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="app/[id]" />
            <Stack.Screen name="source/[id]" />
            <Stack.Screen name="source-app" />
          </Stack>
        </SideloadProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
