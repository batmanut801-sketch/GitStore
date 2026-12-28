import { Ionicons } from "@expo/vector-icons";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { memo, type ReactNode, useCallback, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { FileTypeBadge } from "@/components/file-type-badge";
import { formatCount } from "@/lib/format";
import { metaFor } from "@/lib/categories";
import { useAppStore } from "@/store/useAppStore";
import type { FileType, IndexedApp } from "@/store/types";

type IconName = keyof typeof Ionicons.glyphMap;

export const AppIcon = memo(function AppIcon({ app, size = 60 }: { app: IndexedApp; size?: number }) {
  const radius = size >= 100 ? Radius.hero : Math.round(size * 0.233);
  const [failedUrl, setFailedUrl] = useState("");
  if (app.iconUrl && app.iconUrl !== failedUrl) {
    return (
      <Image
        source={{ uri: app.iconUrl }}
        onError={() => setFailedUrl(app.iconUrl)}
        contentFit="cover"
        accessibilityLabel={`${app.displayName} icon`}
        style={{ width: size, height: size, borderRadius: radius, backgroundColor: Colors.card }}
      />
    );
  }
  return (
    <LinearGradient
      colors={app.iconColors}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={{ width: size, height: size, borderRadius: radius, alignItems: "center", justifyContent: "center", borderCurve: "continuous", overflow: "hidden" }}
    >
      <Ionicons name={(app.glyph as IconName) in Ionicons.glyphMap ? (app.glyph as IconName) : "apps"} size={size * 0.5} color="#fff" />
    </LinearGradient>
  );
});

interface GetProps {
  label?: string;
  onPress: () => void;
  light?: boolean;
  disabled?: boolean;
  a11y?: string;
}

export const GetButton = memo(function GetButton({ label = "GET", onPress, light, disabled, a11y }: GetProps) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={a11y ?? label}
      style={({ pressed }) => [styles.get, light && styles.getLight, pressed && { opacity: 0.7 }, disabled && { opacity: 0.5 }]}
    >
      <Text style={styles.getText}>{label}</Text>
    </Pressable>
  );
});

export function MetaRow({ app, size, version, dark, fileType }: { app: IndexedApp; size?: string; version?: string; dark?: boolean; fileType?: FileType }) {
  const c = dark ? "rgba(255,255,255,0.85)" : Colors.sub;
  const items: { icon: IconName; text: string }[] = [];
  if (size) items.push({ icon: "document-outline", text: size });
  if (version) items.push({ icon: "calendar-outline", text: version });
  return (
    <View style={styles.metaRow}>
      {fileType ? <FileTypeBadge type={fileType} onDark={dark} /> : null}
      {app.sourceId ? null : (
        <>
          <Ionicons name="star" size={14} color={Colors.star} />
          <Text style={[styles.metaText, { color: dark ? "#fff" : Colors.sub }]}>{formatCount(app.stars)}</Text>
        </>
      )}
      {items.map((it) => (
        <View key={it.icon} style={styles.metaItem}>
          <View style={[styles.metaSep, { backgroundColor: dark ? "rgba(255,255,255,0.35)" : Colors.border }]} />
          <Ionicons name={it.icon} size={14} color={c} />
          <Text style={[styles.metaText, { color: c }]} numberOfLines={1} ellipsizeMode="clip">{it.text}</Text>
        </View>
      ))}
    </View>
  );
}

/** Asks before removing a card (window.confirm on web, Alert on phones), then removes it. */
export function useRemoveApp() {
  const removeApp = useAppStore((st) => st.removeApp);
  return useCallback(
    (id: string, name: string, after?: () => void) => {
      const run = () => {
        if (removeApp(id)) after?.();
      };
      if (Platform.OS === "web") {
        if (typeof window !== "undefined" && window.confirm(`Remove ${name} from your catalog?`)) run();
        return;
      }
      Alert.alert(`Remove ${name}?`, "This card is removed from your catalog and won't be added again by scans.", [
        { text: "Cancel", style: "cancel" },
        { text: "Remove", style: "destructive", onPress: run },
      ]);
    },
    [removeApp],
  );
}

export function RemoveButton({ onPress, name }: { onPress: () => void; name: string }) {
  return (
    <Pressable testID={`remove-app-${name}`} onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${name}`} style={styles.removeBtn}>
      <Ionicons name="trash-outline" size={18} color={Colors.sub} />
    </Pressable>
  );
}

export const AppRow = memo(function AppRow({
  app, size, version, fileType, onGet, onGetApp, rank, subtitle, divider,
}: { app: IndexedApp; size?: string; version?: string; fileType?: FileType; onGet?: () => void; onGetApp?: (id: string) => void; rank?: number; subtitle?: string; divider?: boolean }) {
  const router = useRouter();
  const confirmRemove = useRemoveApp();
  const handleGet = useCallback(() => (onGetApp ? onGetApp(app.id) : onGet?.()), [onGetApp, onGet, app.id]);
  return (
    <View style={[styles.rowWrap, divider && styles.rowDivider]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Open ${app.displayName}`}
        onPress={() => router.push({ pathname: "/app/[id]", params: { id: app.id } })}
        style={styles.rowPress}
      >
        {rank !== undefined && <Text style={styles.rank}>{rank}</Text>}
        <AppIcon app={app} size={60} />
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={2}>{app.displayName}</Text>
          <Text style={styles.rowSub} numberOfLines={1}>{app.repo}</Text>
          <Text style={styles.rowSub} numberOfLines={1}>{subtitle ?? app.category}</Text>
          {app.description && app.description !== app.repo && !app.description.startsWith(`${app.repo} —`) ? (
            <Text style={styles.rowSub} numberOfLines={1}>{app.description}</Text>
          ) : null}
          <MetaRow app={app} size={size} version={version} fileType={fileType} />
        </View>
      </Pressable>
      <View style={styles.rowActions}>
        <GetButton onPress={handleGet} a11y={`Get ${app.displayName}`} />
        <RemoveButton name={app.displayName} onPress={() => confirmRemove(app.id, app.displayName)} />
      </View>
    </View>
  );
});

export function ScreenTitle({ title, kicker, right }: { title: string; kicker?: string; right?: ReactNode }) {
  return (
    <View style={styles.titleWrap}>
      <View style={{ flex: 1 }}>
        {kicker ? <Text style={styles.kicker}>{kicker}</Text> : null}
        <Text style={styles.title} accessibilityRole="header">{title}</Text>
      </View>
      {right}
    </View>
  );
}

export function SectionHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={styles.sectionHeader}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {right}
    </View>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <View style={styles.center}>
      <ActivityIndicator color={Colors.accent} />
      <Text style={styles.centerText}>{label}</Text>
    </View>
  );
}

export function EmptyState({ icon, title, message, actionLabel, onAction }: { icon: IconName; title: string; message: string; actionLabel?: string; onAction?: () => void }) {
  return (
    <View style={styles.center}>
      <Ionicons name={icon} size={44} color={Colors.sub} />
      <Text style={styles.emptyTitle}>{title}</Text>
      <Text style={styles.centerText}>{message}</Text>
      {actionLabel && onAction ? <GetButton label={actionLabel} onPress={onAction} /> : null}
    </View>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View style={styles.error} accessibilityRole="alert">
      <Ionicons name="alert-circle" size={20} color={Colors.danger} />
      <Text style={styles.errorText} selectable>{message}</Text>
      {onRetry ? <GetButton label="Retry" onPress={onRetry} /> : null}
    </View>
  );
}

export function Card({ children, padded = true }: { children: ReactNode; padded?: boolean }) {
  return <View style={[styles.card, padded && { padding: 16 }]}>{children}</View>;
}

export { Image };

export const styles = StyleSheet.create({
  catBadge: { alignSelf: "flex-start", maxWidth: "100%", flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  catBadgeText: { fontFamily: Fonts.semiBold, fontSize: 12, flexShrink: 1 },
  autoAdd: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 12, marginHorizontal: SCREEN_PAD, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  autoPage: { flexDirection: "column", alignItems: "stretch", marginTop: 8 },
  autoPageTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  autoPageRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  pageCountRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  pageInputWrap: { width: 96, flexGrow: 0, flexShrink: 0, minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: Colors.accent, backgroundColor: Colors.bg, paddingHorizontal: 12, justifyContent: "center" },
  pageInput: { minHeight: 44, width: "100%", color: Colors.text, fontFamily: Fonts.medium, fontSize: 15, textAlign: "center" },
  autoPageChip: { minWidth: 44, minHeight: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: Colors.bg, paddingHorizontal: 12 },
  autoPageChipOn: { backgroundColor: Colors.accent },
  autoPageChipText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.text },
  autoAddTitle: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  autoAddSub: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub },
  autoAddBadge: { backgroundColor: Colors.get, borderRadius: Radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  autoAddBadgeText: { fontFamily: Fonts.semiBold, fontSize: 12, color: Colors.accent, fontVariant: ["tabular-nums"] },
  get: { minWidth: 72, height: 32, borderRadius: 16, backgroundColor: Colors.get, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  getLight: { backgroundColor: Colors.get },
  getText: { fontFamily: Fonts.bold, fontSize: 14, letterSpacing: 0.3, color: Colors.accent },
  metaRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 4, rowGap: 2, marginTop: 4 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 },
  metaSep: { width: StyleSheet.hairlineWidth * 2, height: 14, marginHorizontal: 2 },
  metaText: { fontFamily: Fonts.medium, fontSize: 13, flexShrink: 0 },
  rowWrap: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10 },
  rowDivider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  rowPress: { flex: 1, flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0 },
  rowActions: { alignItems: "center", gap: 6 },
  removeBtn: { minWidth: 44, minHeight: 32, alignItems: "center", justifyContent: "center" },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { flexShrink: 1, fontFamily: Fonts.semiBold, fontSize: 17, lineHeight: 22, color: Colors.text },
  rowSub: { fontFamily: Fonts.regular, fontSize: 14, lineHeight: 19, color: Colors.sub },
  rank: { fontFamily: Fonts.bold, fontSize: 18, color: Colors.text, width: 22, textAlign: "center", fontVariant: ["tabular-nums"] },
  titleWrap: { flexDirection: "row", alignItems: "flex-end", paddingHorizontal: SCREEN_PAD, paddingTop: 8, paddingBottom: 12, gap: 8 },
  kicker: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.sub, letterSpacing: 0.2 },
  title: { fontFamily: Fonts.bold, fontSize: 34, color: Colors.text, letterSpacing: -0.5 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: SCREEN_PAD, paddingTop: 20, paddingBottom: 8 },
  sectionTitle: { fontFamily: Fonts.bold, fontSize: 22, letterSpacing: -0.3, color: Colors.text },
  center: { alignItems: "center", justifyContent: "center", gap: 10, padding: 32 },
  centerText: { fontFamily: Fonts.regular, fontSize: 15, color: Colors.sub, textAlign: "center" },
  emptyTitle: { fontFamily: Fonts.semiBold, fontSize: 20, color: Colors.text },
  error: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: Colors.dangerBg, borderWidth: 1, borderColor: Colors.dangerBorder, borderRadius: Radius.card, padding: 12, marginHorizontal: SCREEN_PAD, marginBottom: 8 },
  errorText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, color: Colors.danger },
  card: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", marginHorizontal: SCREEN_PAD, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
});

export function CategoryBadge({ category }: { category: string }) {
  const meta = metaFor(category);
  return (
    <View style={[styles.catBadge, { backgroundColor: meta.tint }]}>
      <Ionicons name={meta.icon} size={12} color={meta.color} />
      <Text style={[styles.catBadgeText, { color: meta.color }]} numberOfLines={1}>{category}</Text>
    </View>
  );
}

function PageCountInput({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const [text, setText] = useState(value > 0 ? String(value) : "");
  const [focused, setFocused] = useState(false);
  const commit = useCallback(() => {
    const n = Number.parseInt(text, 10);
    if (Number.isFinite(n) && n >= 1) onChange(n);
    else if (text === "" && value === 0) setText("");
    else setText(value > 0 ? String(value) : "");
  }, [text, value, onChange]);
  return (
    <View style={styles.pageInputWrap}>
      <TextInput
        testID="max-pages-input"
        value={focused ? text : value > 0 ? String(value) : ""}
        onChangeText={(t) => {
          const clean = t.replace(/[^0-9]/g, "").slice(0, 6);
          setText(clean);
          const n = Number.parseInt(clean, 10);
          if (Number.isFinite(n) && n >= 1) onChange(n);
        }}
        onFocus={() => {
          setText(value > 0 ? String(value) : "");
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
          commit();
        }}
        onSubmitEditing={commit}
        keyboardType="number-pad"
        returnKeyType="done"
        placeholder="All"
        placeholderTextColor={Colors.sub}
        accessibilityLabel="Custom number of pages to scan"
        style={styles.pageInput}
      />
    </View>
  );
}

export const AUTO_PAGE_CHOICES = [3, 5, 10] as const;
export const AUTO_DELAY_CHOICES = [1, 2, 3, 5] as const;

/** Toggle card for automatic multi-page GitHub crawling, with a page cap picker. */
export function AutoPageToggle({ value, onChange, max, onMax, delay, onDelay, needsAutoAdd }: { value: boolean; onChange: (v: boolean) => void; max: number; onMax: (n: number) => void; delay: number; onDelay: (n: number) => void; needsAutoAdd: boolean }) {
  return (
    <View style={[styles.autoAdd, styles.autoPage]}>
      <View style={styles.autoPageTop}>
        <Ionicons name="layers" size={18} color={value ? Colors.accent : Colors.sub} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.autoAddTitle}>Auto-Advance Pages</Text>
          <Text style={styles.autoAddSub}>
            {value && needsAutoAdd ? "Turn on Auto-Add to Catalog for the crawl to run" : "Automatically scan next GitHub pages (Page 1, 2, 3...) and auto-add found files to catalog"}
          </Text>
        </View>
        <Switch value={value} onValueChange={onChange} accessibilityLabel="Auto-Advance Pages" />
      </View>
      <View style={styles.autoPageRow}>
          <Text style={styles.autoAddSub}>Pages to scan automatically</Text>
          {AUTO_PAGE_CHOICES.map((n) => (
            <Pressable key={n} onPress={() => onMax(n)} accessibilityRole="button" accessibilityState={{ selected: max === n }} accessibilityLabel={`Crawl up to ${n} pages`} style={[styles.autoPageChip, max === n && styles.autoPageChipOn]}>
              <Text style={[styles.autoPageChipText, max === n && { color: "#fff" }]}>{n}</Text>
            </Pressable>
          ))}
          <Pressable testID="auto-pages-all" onPress={() => onMax(0)} accessibilityRole="button" accessibilityState={{ selected: max === 0 }} accessibilityLabel="Scan all pages until no more results" style={[styles.autoPageChip, max === 0 && styles.autoPageChipOn]}>
            <Text style={[styles.autoPageChipText, max === 0 && { color: "#fff" }]}>All pages</Text>
          </Pressable>
        </View>
      <View style={styles.pageCountRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.autoAddTitle}>Number of pages to scan</Text>
          <Text style={styles.autoAddSub}>{"Type any number, or tap All pages for no limit"}</Text>
        </View>
        <PageCountInput value={max} onChange={onMax} />
      </View>
      {value ? (
        <>
          <View style={styles.autoPageRow}>
            <Text style={styles.autoAddSub}>Delay between pages</Text>
            {AUTO_DELAY_CHOICES.map((n) => (
              <Pressable key={n} onPress={() => onDelay(n)} accessibilityRole="button" accessibilityState={{ selected: delay === n }} accessibilityLabel={`Wait ${n} seconds between pages`} style={[styles.autoPageChip, delay === n && styles.autoPageChipOn]}>
                <Text style={[styles.autoPageChipText, delay === n && { color: "#fff" }]}>{n}s</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.autoAddSub}>Longer delays reduce GitHub rate-limiting risk.</Text>
        </>
      ) : null}
    </View>
  );
}

export function AutoAddToggle({ value, onChange, count }: { value: boolean; onChange: (v: boolean) => void; count: number }) {
  return (
    <View style={styles.autoAdd}>
      <Ionicons name="flash" size={18} color={value ? Colors.accent : Colors.sub} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={styles.autoAddTitle}>Auto-Add to Catalog</Text>
        <Text style={styles.autoAddSub}>{value ? "Found files become cards automatically" : "Found files are listed but not added"}</Text>
      </View>
      <View style={styles.autoAddBadge} accessibilityLabel={`${count} added to cards`}>
        <Text style={styles.autoAddBadgeText}>{count} added</Text>
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel="Auto-Add to Catalog" />
    </View>
  );
}

