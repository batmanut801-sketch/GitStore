import { Ionicons } from "@expo/vector-icons";
import { useCallback, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import WebView, { type WebViewMessageEvent } from "react-native-webview";
import { Colors } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { autoAddForQuery, useViewerAutoAdd } from "@/lib/viewer-autoadd";
import { buildGithubSearchUrl, type GithubViewerProps } from "./github-viewer-shared";

/** Collects repository links on the page now and as GitHub loads more. */
const DETECT_JS = `
(function () {
  if (window.__ipaScan) return;
  window.__ipaScan = true;
  var sent = {};
  function scan() {
    var out = [];
    var links = document.querySelectorAll('a[href^="/"]');
    for (var i = 0; i < links.length; i++) {
      var h = links[i].getAttribute('href');
      if (h && /^\\/[\\w.-]+\\/[\\w.-]+\\/?$/.test(h) && !sent[h]) { sent[h] = 1; out.push(h); }
    }
    if (out.length) window.ReactNativeWebView.postMessage(JSON.stringify(out));
  }
  var timer = null;
  function later() { if (timer) return; timer = setTimeout(function () { timer = null; scan(); }, 800); }
  scan();
  window.addEventListener('scroll', later, { passive: true });
  if (window.MutationObserver) new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
})();
true;
`;

export function GithubViewer({ visible, query, onClose }: GithubViewerProps) {
  const insets = useSafeAreaInsets();
  const ref = useRef<WebView>(null);
  const [nav, setNav] = useState({ back: false, forward: false });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const url = useMemo(() => buildGithubSearchUrl(query), [query]);
  const { added, scanned, skipped, alreadySkipped, message, offerLinks, markAdded } = useViewerAutoAdd({ active: visible, query });

  const [opening, setOpening] = useState(false);
  const openExternal = useCallback(async () => {
    setOpening(true);
    try {
      await Linking.openURL(url);
    } catch (e) {
      console.warn("Open GitHub failed", e);
    }
    try {
      const ids = await autoAddForQuery(query);
      if (ids.length > 0) markAdded(ids);
    } catch (e) {
      console.warn("Background auto-add failed", e);
    } finally {
      setOpening(false);
    }
  }, [url, query, markAdded]);

  const onMessage = useCallback(
    (e: WebViewMessageEvent) => {
      try {
        const links = JSON.parse(e.nativeEvent.data) as string[];
        if (Array.isArray(links)) offerLinks(links);
      } catch (err) {
        console.warn("Bad viewer message", err);
      }
    },
    [offerLinks],
  );

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={() => onClose(added)}>
      <View style={[styles.root, { paddingTop: insets.top }]}>
        <View style={styles.bar}>
          <Pressable onPress={() => ref.current?.goBack()} disabled={!nav.back} accessibilityRole="button" accessibilityLabel="Back" style={[styles.icon, !nav.back && styles.off]}>
            <Ionicons name="chevron-back" size={22} color={Colors.accent} />
          </Pressable>
          <Pressable onPress={() => ref.current?.goForward()} disabled={!nav.forward} accessibilityRole="button" accessibilityLabel="Forward" style={[styles.icon, !nav.forward && styles.off]}>
            <Ionicons name="chevron-forward" size={22} color={Colors.accent} />
          </Pressable>
          <Pressable onPress={() => { setFailed(null); ref.current?.reload(); }} accessibilityRole="button" accessibilityLabel="Reload" style={styles.icon}>
            <Ionicons name="reload" size={20} color={Colors.accent} />
          </Pressable>
          <View style={styles.queryBox}>
            <Ionicons name="logo-github" size={16} color={Colors.sub} />
            <Text style={styles.queryText} numberOfLines={1}>{query}</Text>
          </View>
          <Pressable onPress={() => onClose(added)} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
            <Text style={styles.doneText}>Done</Text>
          </Pressable>
        </View>
        <View style={styles.badge}>
          <View style={styles.dot} />
          <Text style={styles.badgeText} numberOfLines={2}>
            Auto-Add Active: {added.length} file{added.length === 1 ? "" : "s"} added to cards · {scanned} repos checked{skipped > 0 ? ` · ${skipped} skipped (no matching file / unknown size)` : ""}{alreadySkipped > 0 ? ` · ${alreadySkipped} already scanned & skipped` : ""}
          </Text>
        </View>
        {message ? <Text style={styles.warn} selectable>{message}</Text> : null}
        <View style={styles.web}>
          {failed ? (
            <View style={styles.center}>
              <Text style={styles.warn} selectable>{failed}</Text>
              <Pressable onPress={() => { setFailed(null); ref.current?.reload(); }} accessibilityRole="button" style={styles.retry}>
                <Text style={styles.doneText}>Retry</Text>
              </Pressable>
            </View>
          ) : (
            <WebView
              ref={ref}
              sharedCookiesEnabled
              thirdPartyCookiesEnabled
              domStorageEnabled
              source={{ uri: url }}
              injectedJavaScript={DETECT_JS}
              onMessage={onMessage}
              onNavigationStateChange={(s) => setNav({ back: s.canGoBack, forward: s.canGoForward })}
              onLoadStart={() => setLoading(true)}
              onLoadEnd={() => setLoading(false)}
              onError={(e) => setFailed(e.nativeEvent.description || "Could not load GitHub.")}
              onHttpError={(e) => e.nativeEvent.statusCode >= 500 && setFailed(`GitHub returned ${e.nativeEvent.statusCode}.`)}
              startInLoadingState
              renderLoading={() => <ActivityIndicator style={StyleSheet.absoluteFill} color={Colors.accent} />}
            />
          )}
          {loading && !failed ? <ActivityIndicator style={styles.spin} color={Colors.accent} /> : null}
        </View>
        <Pressable onPress={() => void openExternal()} disabled={opening} accessibilityRole="button" style={[styles.catalogBtn, opening && { opacity: 0.7 }]}>
          {opening ? <ActivityIndicator color="#fff" /> : <Ionicons name="open-outline" size={18} color="#fff" />}
          <Text style={styles.catalogText}>{opening ? "Auto-adding cards…" : "Open GitHub in new tab"}</Text>
        </Pressable>
        <Pressable onPress={() => onClose(added)} accessibilityRole="button" style={[styles.catalogBtn, { marginBottom: insets.bottom + 8 }]}>
          <Ionicons name="albums" size={18} color="#fff" />
          <Text style={styles.catalogText}>View Catalog Cards</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  bar: { flexDirection: "row", alignItems: "center", gap: 2, paddingHorizontal: 8, minHeight: 48 },
  icon: { width: 40, height: 44, alignItems: "center", justifyContent: "center" },
  off: { opacity: 0.35 },
  queryBox: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6, height: 36, borderRadius: 10, backgroundColor: Colors.input, paddingHorizontal: 10 },
  queryText: { flex: 1, fontFamily: Fonts.medium, fontSize: 14, color: Colors.text },
  done: { minHeight: 44, paddingHorizontal: 10, justifyContent: "center" },
  doneText: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.accent },
  badge: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 6 },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: Colors.green },
  badgeText: { flex: 1, fontFamily: Fonts.medium, fontSize: 13, color: Colors.text },
  warn: { paddingHorizontal: 14, paddingBottom: 6, fontFamily: Fonts.regular, fontSize: 13, color: Colors.danger },
  web: { flex: 1, backgroundColor: Colors.bg },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  retry: { minHeight: 44, justifyContent: "center", paddingHorizontal: 20 },
  spin: { position: "absolute", top: 12, alignSelf: "center" },
  catalogBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 48, marginHorizontal: 14, marginTop: 8, borderRadius: 12, backgroundColor: Colors.accent },
  catalogText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
});
