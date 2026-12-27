import { Ionicons } from "@expo/vector-icons";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAppStore } from "@/store/useAppStore";
import { Colors } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";

type IconName = keyof typeof Ionicons.glyphMap;
const TABS: { name: string; title: string; icon: IconName; active: IconName }[] = [
  { name: "index", title: "Today", icon: "newspaper-outline", active: "newspaper" },
  { name: "apps", title: "Apps", icon: "layers-outline", active: "layers" },
  { name: "search", title: "Search", icon: "search-outline", active: "search" },
  { name: "scanner", title: "Scanner", icon: "scan-outline", active: "scan" },
  { name: "updates", title: "Updates", icon: "arrow-down-circle-outline", active: "arrow-down-circle" },
  { name: "sources", title: "Sources", icon: "albums-outline", active: "albums" },
];

export default function TabLayout() {
  const insets = useSafeAreaInsets();
  const pending = useAppStore((s) => s.tracked.filter((t) => t.hasUpdate).length);
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.accent,
        tabBarInactiveTintColor: Colors.sub,
        tabBarLabelStyle: { fontFamily: Fonts.medium, fontSize: 11 },
        tabBarStyle: { backgroundColor: Colors.tabBar, borderTopColor: Colors.tabBorder, height: 56 + Math.max(insets.bottom, 8), paddingBottom: Math.max(insets.bottom, 8), paddingTop: 6 },
      }}
    >
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            sceneStyle: { backgroundColor: Colors.bg, paddingTop: insets.top },
            tabBarBadge: t.name === "updates" && pending > 0 ? pending : undefined,
            tabBarBadgeStyle: { backgroundColor: Colors.danger, fontFamily: Fonts.semiBold },
            tabBarIcon: ({ focused, color }) => <Ionicons name={focused ? t.active : t.icon} size={26} color={color} />,
          }}
        />
      ))}
    </Tabs>
  );
}
