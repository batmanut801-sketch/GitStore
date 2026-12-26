import { setBrowseList } from "@/lib/browse";
import { useRouter } from "expo-router";
import { memo, useCallback, useMemo, useState } from "react";
import { Ionicons } from "@expo/vector-icons";
import { FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSideload } from "@/components/sideload-sheet";
import { FileTypeBadge } from "@/components/file-type-badge";
import { releaseFileType } from "@/lib/file-types";
import { AppIcon, AppRow, EmptyState, GetButton, ScreenTitle, SectionHeader } from "@/components/ui";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { type AppWithRelease, useCatalog } from "@/lib/hooks";
import { getAllCategories, useAppStore } from "@/store/useAppStore";

const LIST_PROPS = {
  horizontal: true,
  showsHorizontalScrollIndicator: false,
  removeClippedSubviews: true,
  maxToRenderPerBatch: 8,
  windowSize: 5,
  initialNumToRender: 6,
} as const;

const FEATURE_W = 264;
const SHELF_W = 110;

const CategoryPill = memo(function CategoryPill({ name, selected, onSelect }: { name: string; selected: boolean; onSelect: (c: string) => void }) {
  const press = useCallback(() => onSelect(name), [onSelect, name]);
  return (
    <Pressable onPress={press} accessibilityRole="button" accessibilityState={{ selected }} style={[styles.pill, selected && styles.pillOn]}>
      <Text style={[styles.pillText, selected && styles.pillTextOn]}>{name}</Text>
    </Pressable>
  );
});

interface CardProps {
  item: AppWithRelease;
  onOpen: (id: string) => void;
  onGet: (id: string) => void;
  onRemove?: (id: string) => void;
}

const FeatureCard = memo(function FeatureCard({ item: { app, release }, onOpen, onGet, onRemove }: CardProps) {
  const open = useCallback(() => onOpen(app.id), [onOpen, app.id]);
  const get = useCallback(() => onGet(app.id), [onGet, app.id]);
  const remove = useCallback(() => onRemove?.(app.id), [onRemove, app.id]);
  return (
    <View style={[styles.feature, { backgroundColor: app.iconColors[1] }]}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${app.displayName}`} onPress={open} style={styles.cardPress}>
        <View style={styles.featureTop}>
          <Text style={styles.featureKicker} numberOfLines={1}>{app.category.toUpperCase()}</Text>
          {release ? <FileTypeBadge type={releaseFileType(release)} onDark /> : null}
        </View>
        <Text style={styles.featureName} numberOfLines={1}>{app.displayName}</Text>
        <Text style={styles.featureTag} numberOfLines={1}>{app.tagline}</Text>
      </Pressable>
      <View style={styles.featureBottom}>
        <AppIcon app={app} size={40} />
        <GetButton light onPress={get} a11y={`Get ${app.displayName}`} />
      </View>
      {onRemove ? (
        <Pressable onPress={remove} testID={`top-remove-${app.id}`} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${app.displayName} from top cards`} style={styles.featureRemove}>
          <Ionicons name="close" size={16} color="#fff" />
        </Pressable>
      ) : null}
    </View>
  );
});

const ShelfCard = memo(function ShelfCard({ item: { app, release }, onOpen, onGet }: CardProps) {
  const open = useCallback(() => onOpen(app.id), [onOpen, app.id]);
  const get = useCallback(() => onGet(app.id), [onGet, app.id]);
  return (
    <View style={styles.shelf}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${app.displayName}`} onPress={open} style={styles.shelfPress}>
        <AppIcon app={app} size={72} />
        <Text style={styles.shelfName} numberOfLines={1}>{app.name}</Text>
        {release ? <FileTypeBadge type={releaseFileType(release)} /> : null}
        <Text style={styles.shelfSub} numberOfLines={1}>{release?.fileSizeFormatted}</Text>
      </Pressable>
      <GetButton onPress={get} a11y={`Get ${app.displayName}`} />
    </View>
  );
});

const keyOfApp = (item: AppWithRelease) => item.app.id;
const keyOfCat = (c: string) => c;
const getFeatureLayout = (_: ArrayLike<AppWithRelease> | null | undefined, index: number) => ({ length: FEATURE_W + 12, offset: (FEATURE_W + 12) * index, index });
const getShelfLayout = (_: ArrayLike<AppWithRelease> | null | undefined, index: number) => ({ length: SHELF_W + 12, offset: (SHELF_W + 12) * index, index });

export default function AppsScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const openSideload = useSideload();
  const catalog = useCatalog();
  const [cat, setCat] = useState<string>("All");
  const customCategories = useAppStore((st) => st.customCategories);
  const CATS = useMemo(() => getAllCategories(customCategories), [customCategories]);

  const pinnedTopIds = useAppStore((st) => st.pinnedTopIds);
  const hiddenTopIds = useAppStore((st) => st.hiddenTopIds);
  const addTopCard = useAppStore((st) => st.addTopCard);
  const removeTopCard = useAppStore((st) => st.removeTopCard);
  const resetTopCards = useAppStore((st) => st.resetTopCards);
  const [pickOpen, setPickOpen] = useState(false);
  const featured = useMemo(() => {
    const byId = new Map(catalog.map((c) => [c.app.id, c]));
    const pinned = pinnedTopIds.map((id) => byId.get(id)).filter((c): c is AppWithRelease => !!c);
    const hidden = new Set(hiddenTopIds);
    const rest = catalog.filter((c) => !hidden.has(c.app.id) && !pinnedTopIds.includes(c.app.id)).slice(0, 5);
    return [...pinned, ...rest].slice(0, 12);
  }, [catalog, pinnedTopIds, hiddenTopIds]);
  const featuredIds = useMemo(() => new Set(featured.map((f) => f.app.id)), [featured]);
  const pickable = useMemo(() => catalog.filter((c) => !featuredIds.has(c.app.id)), [catalog, featuredIds]);
  const pick = useCallback((id: string) => addTopCard(id), [addTopCard]);
  const chart = useMemo(() => catalog.filter((c) => cat === "All" || c.app.category === cat).slice(0, 10), [catalog, cat]);
  const tools = useMemo(() => catalog.filter((c) => c.app.category === "Utilities"), [catalog]);

  const go = useCallback(
    (id: string) => {
      setBrowseList(catalog.map((x) => x.app.id));
      router.push({ pathname: "/app/[id]", params: { id } });
    },
    [router, catalog],
  );

  const renderFeature = useCallback(({ item }: { item: AppWithRelease }) => <FeatureCard item={item} onOpen={go} onGet={openSideload} onRemove={removeTopCard} />, [go, openSideload, removeTopCard]);
  const renderShelf = useCallback(({ item }: { item: AppWithRelease }) => <ShelfCard item={item} onOpen={go} onGet={openSideload} />, [go, openSideload]);
  const renderPill = useCallback(({ item }: { item: string }) => <CategoryPill name={item} selected={item === cat} onSelect={setCat} />, [cat]);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!q) return [];
    const terms = q.split(/\s+/);
    return catalog.filter(({ app }) => {
      const hay = `${app.displayName} ${app.name} ${app.repo} ${app.category} ${app.description} ${app.tagline}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [catalog, q]);
  const clearQuery = useCallback(() => setQuery(""), []);
  const scrollStyle = useMemo(() => ({ paddingTop: insets.top + 16, paddingBottom: insets.bottom + 100 }), [insets.top, insets.bottom]);

  return (
    <ScrollView style={styles.root} contentContainerStyle={scrollStyle}>
      <ScreenTitle title="Apps" />
      <View style={styles.bar}>
        <Ionicons name="search" size={18} color={Colors.sub} />
        <TextInput
          testID="my-cards-search"
          value={query}
          onChangeText={setQuery}
          placeholder="Search my cards: title, developer, category"
          placeholderTextColor={Colors.sub}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search my cards"
          style={styles.input}
        />
        {query ? (
          <Pressable onPress={clearQuery} hitSlop={12} accessibilityRole="button" accessibilityLabel="Clear my cards search">
            <Ionicons name="close-circle" size={18} color={Colors.sub} />
          </Pressable>
        ) : null}
      </View>
      {q ? (
        <>
          <SectionHeader title={`My Cards · ${matches.length} ${matches.length === 1 ? "result" : "results"}`} />
          <View style={styles.list} testID="my-cards-results">
            {matches.length === 0 ? (
              <EmptyState icon="search-outline" title="No matching cards" message={`None of your saved cards match “${query.trim()}”.`} actionLabel="Clear search" onAction={clearQuery} />
            ) : (
              matches.map(({ app, release }, i) => (
                <AppRow key={app.id} app={app} size={release?.fileSizeFormatted} fileType={release ? releaseFileType(release) : undefined} divider={i < matches.length - 1} onGetApp={openSideload} />
              ))
            )}
          </View>
        </>
      ) : (
      <>
      <View style={styles.topBar}>
        <Pressable onPress={() => setPickOpen(true)} testID="top-add-favorite" accessibilityRole="button" accessibilityLabel="Add favorite card to top cards" style={styles.topBtn}>
          <Ionicons name="add" size={16} color={Colors.accent} />
          <Text style={styles.topBtnText}>Add Favorite</Text>
        </Pressable>
        {pinnedTopIds.length > 0 || hiddenTopIds.length > 0 ? (
          <Pressable onPress={resetTopCards} testID="top-reset" accessibilityRole="button" accessibilityLabel="Reset top cards" style={styles.topBtn}>
            <Text style={styles.topBtnText}>Reset</Text>
          </Pressable>
        ) : null}
      </View>
      {featured.length === 0 ? (
        <Text style={styles.topEmpty}>No top cards. Tap Add Favorite to pick some from your catalog.</Text>
      ) : null}
      <FlatList {...LIST_PROPS} data={featured} keyExtractor={keyOfApp} renderItem={renderFeature} getItemLayout={getFeatureLayout} style={styles.noGrow} contentContainerStyle={styles.hRow} />

      <SectionHeader title="Top Free IPAs" />
      <FlatList {...LIST_PROPS} data={CATS} extraData={cat} keyExtractor={keyOfCat} renderItem={renderPill} style={styles.noGrow} contentContainerStyle={styles.pills} />
      <View style={styles.list}>
        {chart.length === 0 ? (
          <EmptyState icon="apps-outline" title="No apps here yet" message={`Nothing indexed in ${cat}. Try a scan.`} />
        ) : (
          chart.map(({ app, release }, i) => (
            <AppRow key={app.id} app={app} rank={i + 1} size={release?.fileSizeFormatted} fileType={release ? releaseFileType(release) : undefined} divider={i < chart.length - 1} onGetApp={openSideload} />
          ))
        )}
      </View>

      {tools.length > 0 ? (
        <>
          <SectionHeader title="Essential Tools for Sideloading" />
          <FlatList {...LIST_PROPS} data={tools} keyExtractor={keyOfApp} renderItem={renderShelf} getItemLayout={getShelfLayout} style={styles.noGrow} contentContainerStyle={styles.hRow} />
        </>
      ) : null}
      </>
      )}
      <Modal visible={pickOpen} transparent animationType="fade" onRequestClose={() => setPickOpen(false)}>
        <View style={styles.modalFill}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setPickOpen(false)} accessibilityRole="button" accessibilityLabel="Dismiss" />
          <View style={styles.dialog}>
            <Text style={styles.dialogTitle}>Add Favorite Cards</Text>
            <ScrollView style={styles.dialogList} showsVerticalScrollIndicator={false}>
              {pickable.length === 0 ? (
                <Text style={styles.topEmpty}>Every card in your catalog is already in the top cards.</Text>
              ) : (
                pickable.map(({ app }) => (
                  <Pressable key={app.id} onPress={() => pick(app.id)} testID={`top-pick-${app.id}`} accessibilityRole="button" accessibilityLabel={`Add ${app.displayName} to top cards`} style={styles.pickRow}>
                    <AppIcon app={app} size={36} />
                    <Text style={styles.pickName} numberOfLines={1}>{app.displayName}</Text>
                    <Ionicons name="add-circle-outline" size={22} color={Colors.accent} />
                  </Pressable>
                ))
              )}
            </ScrollView>
            <Pressable onPress={() => setPickOpen(false)} accessibilityRole="button" style={styles.dialogDone}>
              <Text style={styles.pickName}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  topBar: { flexDirection: "row", gap: 8, paddingHorizontal: SCREEN_PAD, paddingBottom: 8 },
  topBtn: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 36, paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  topBtnText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.accent },
  topEmpty: { fontFamily: Fonts.regular, fontSize: 14, color: Colors.sub, paddingHorizontal: SCREEN_PAD, paddingVertical: 8 },
  featureRemove: { position: "absolute", top: 8, right: 8, width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(0,0,0,0.35)" },
  modalFill: { flex: 1, backgroundColor: Colors.overlay, justifyContent: "center", paddingHorizontal: 24 },
  dialog: { backgroundColor: Colors.card, borderRadius: Radius.card, borderCurve: "continuous", padding: 16, gap: 8, maxHeight: "80%" },
  dialogTitle: { fontFamily: Fonts.bold, fontSize: 20, color: Colors.text },
  dialogList: { flexGrow: 0 },
  pickRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52 },
  pickName: { flex: 1, fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
  dialogDone: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: SCREEN_PAD, marginBottom: 12, minHeight: 44, paddingHorizontal: 12, borderRadius: 12, backgroundColor: Colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  input: { flex: 1, minHeight: 44, fontFamily: Fonts.regular, fontSize: 16, color: Colors.text },
  noGrow: { flexGrow: 0 },
  cardPress: { gap: 2 },
  shelfPress: { alignItems: "center", gap: 6 },
  pillTextOn: { color: "#fff" },
  root: { flex: 1, backgroundColor: Colors.bg },
  hRow: { paddingHorizontal: SCREEN_PAD, gap: 12 },
  feature: { width: FEATURE_W, height: 140, borderRadius: 18, borderCurve: "continuous", padding: 14, gap: 4, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.18)" },
  featureTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  featureKicker: { flexShrink: 1, fontFamily: Fonts.bold, fontSize: 11, letterSpacing: 0.6, color: "rgba(255,255,255,0.8)" },
  featureName: { fontFamily: Fonts.bold, fontSize: 18, color: "#fff" },
  featureTag: { fontFamily: Fonts.regular, fontSize: 12.5, color: "rgba(255,255,255,0.85)" },
  featureBottom: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: "auto" },
  pills: { paddingHorizontal: SCREEN_PAD, gap: 8, paddingBottom: 8, paddingRight: SCREEN_PAD + 16 },
  pill: { minHeight: 36, paddingHorizontal: 16, borderRadius: Radius.pill, backgroundColor: Colors.card, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  pillOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  pillText: { fontFamily: Fonts.semiBold, fontSize: 14, color: Colors.text },
  list: { marginHorizontal: SCREEN_PAD, backgroundColor: Colors.card, borderRadius: Radius.card, paddingHorizontal: 14, borderCurve: "continuous" },
  shelf: { width: SHELF_W, alignItems: "center", gap: 6, backgroundColor: Colors.card, borderRadius: Radius.card, padding: 12 },
  shelfName: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.text },
  shelfSub: { fontFamily: Fonts.regular, fontSize: 12, color: Colors.sub },
});
