import { Ionicons } from "@expo/vector-icons";
import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import WebView from "react-native-webview";
import { Colors } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { checkRateLimit, logGithubError } from "@/lib/github";
import { type LoginProvider, normalizeLoginUrl, PROVIDERS, providerMeta } from "@/lib/logins";
import { useResetOnOpen } from "@/lib/use-reset-on-open";
import { useAppStore } from "@/store/useAppStore";

const isWeb = process.env.EXPO_OS === "web";

/** In-app browser for signing in to GitHub, Google, Apple or any other site, with a list of saved accounts. */
export function GithubLoginSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const ref = useRef<WebView>(null);
  const token = useAppStore((s) => s.token);
  const useToken = useAppStore((s) => s.useToken);
  const logins = useAppStore((s) => s.savedLogins);
  const activeId = useAppStore((s) => s.activeLoginId);
  const addLogin = useAppStore((s) => s.addSavedLogin);
  const removeLogin = useAppStore((s) => s.removeSavedLogin);
  const setActive = useAppStore((s) => s.setActiveLogin);
  const captureSession = useAppStore((s) => s.captureLoginSession);

  const [provider, setProvider] = useState<LoginProvider>("github");
  const [customUrl, setCustomUrl] = useState("");
  const [label, setLabel] = useState("");
  const [browsing, setBrowsing] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [curUrl, setCurUrl] = useState("");

  useResetOnOpen(visible, () => {
    setBrowsing(null);
    setFailed(null);
    setNotice(null);
    setLabel("");
  });

  const targetUrl = provider === "custom" ? normalizeLoginUrl(customUrl) : providerMeta(provider).url;

  const openUrl = useCallback(async (url: string) => {
    setFailed(null);
    if (isWeb) {
      try {
        await Linking.openURL(url);
      } catch (e) {
        console.warn("Open login page failed", e);
        setNotice({ ok: false, text: "Could not open that page." });
      }
      return;
    }
    setCurUrl(url);
    setBrowsing(url);
  }, []);

  const start = useCallback(() => {
    if (!targetUrl) {
      setNotice({ ok: false, text: "Enter a valid web address, e.g. login.example.com" });
      return;
    }
    setNotice(null);
    void openUrl(targetUrl);
  }, [targetUrl, openUrl]);

  const save = useCallback(async () => {
    if (!targetUrl) {
      setNotice({ ok: false, text: "Enter a valid web address first." });
      return;
    }
    if (!label.trim()) {
      setNotice({ ok: false, text: "Enter the username or email so you can recognise this account." });
      return;
    }
    const id = addLogin({ provider, label, loginUrl: targetUrl });
    if (!id) {
      setNotice({ ok: false, text: "Could not save this account." });
      return;
    }
    const captured = await captureSession(id);
    setNotice({
      ok: true,
      text: captured ? `Saved ${label.trim()} with its signed-in session.` : `Saved ${label.trim()}. Sign in first to keep its session for switching.`,
    });
    setLabel("");
  }, [targetUrl, label, provider, addLogin, captureSession]);

  const switchAccount = useCallback(
    async (id: string, name: string, url: string) => {
      const result = await setActive(id);
      if (result === "failed") {
        setNotice({ ok: false, text: `Could not switch to ${name}.` });
        return;
      }
      if (result === "restored") {
        setNotice({ ok: true, text: `Switched to ${name}.` });
        setCurUrl(url);
        if (browsing) {
          setBrowsing(url);
          ref.current?.reload();
        }
        return;
      }
      setNotice({ ok: true, text: `Switched to ${name}. No saved session yet, so sign in once.` });
      void openUrl(url);
    },
    [setActive, openUrl, browsing],
  );

  const done = useCallback(() => {
    if (activeId) void captureSession(activeId);
    if (browsing) {
      setBrowsing(null);
      return;
    }
    checkRateLimit(useToken ? token || undefined : undefined).catch((e) => logGithubError("Rate limit check failed", e));
    onClose();
  }, [browsing, onClose, token, useToken, activeId, captureSession]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={done}>
      <View style={[s.root, { paddingTop: insets.top }]}>
        <View style={s.bar}>
          <Ionicons name="person-circle-outline" size={22} color={Colors.text} />
          <Text style={s.title} numberOfLines={1}>{browsing ? "Sign in" : "Accounts & Logins"}</Text>
          <Pressable testID="github-login-done" onPress={done} accessibilityRole="button" accessibilityLabel={browsing ? "Back to accounts" : "Done"} style={s.icon}>
            <Text style={s.done}>{browsing ? "Back" : "Done"}</Text>
          </Pressable>
        </View>
        {browsing ? (
          failed ? (
            <View style={s.center}>
              <Text style={s.err} selectable>{failed}</Text>
              <Pressable onPress={() => { setFailed(null); ref.current?.reload(); }} accessibilityRole="button" style={s.btn}><Text style={s.btnText}>Retry</Text></Pressable>
            </View>
          ) : (
            <View style={{ flex: 1 }}>
              <WebView
                ref={ref}
                source={{ uri: browsing }}
                sharedCookiesEnabled
                thirdPartyCookiesEnabled
                domStorageEnabled
                javaScriptEnabled
                onNavigationStateChange={(n) => setCurUrl(n.url)}
                onLoadStart={() => setLoading(true)}
                onLoadEnd={() => setLoading(false)}
                onError={(e) => setFailed(e.nativeEvent.description || "The page could not load.")}
                onHttpError={(e) => setFailed(`The site answered ${e.nativeEvent.statusCode}.`)}
                style={{ flex: 1, backgroundColor: Colors.bg }}
              />
              {loading ? <ActivityIndicator color={Colors.accent} style={s.spin} /> : null}
              <Text style={[s.foot, { paddingBottom: Math.max(insets.bottom, 8) }]} numberOfLines={1}>{curUrl}</Text>
            </View>
          )
        ) : (
          <ScrollView contentContainerStyle={[s.content, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled">
            <Text style={s.section}>Account type</Text>
            <View style={s.chips}>
              {PROVIDERS.map((p) => (
                <Pressable key={p.id} testID={`provider-${p.id}`} onPress={() => setProvider(p.id)} accessibilityRole="button" accessibilityState={{ selected: provider === p.id }} style={[s.chip, provider === p.id && s.chipOn]}>
                  <Ionicons name={p.icon} size={16} color={provider === p.id ? "#fff" : Colors.accent} />
                  <Text style={[s.chipText, provider === p.id && { color: "#fff" }]}>{p.label}</Text>
                </Pressable>
              ))}
            </View>
            {provider === "custom" ? (
              <TextInput testID="login-url" value={customUrl} onChangeText={setCustomUrl} placeholder="Login page, e.g. login.example.com" placeholderTextColor={Colors.sub} autoCapitalize="none" autoCorrect={false} keyboardType="url" style={s.input} />
            ) : null}
            <Pressable testID="login-open" onPress={start} accessibilityRole="button" style={s.btn}>
              <Text style={s.btnText}>{isWeb ? "Open sign-in page in a browser tab" : "Open sign-in browser"}</Text>
            </Pressable>
            <Text style={s.hint}>Sign in on the page that opens; the browser keeps your session. Then come back and save the account below.</Text>

            <Text style={s.section}>Save this account</Text>
            <TextInput testID="login-label" value={label} onChangeText={(t) => { setLabel(t); setNotice(null); }} placeholder="Username or email" placeholderTextColor={Colors.sub} autoCapitalize="none" autoCorrect={false} style={s.input} />
            <Pressable testID="login-save" onPress={save} accessibilityRole="button" style={[s.btn, s.btnAlt]}>
              <Text style={s.btnAltText}>Save to Saved Logins</Text>
            </Pressable>
            {notice ? <Text style={notice.ok ? s.ok : s.err} testID="login-notice" selectable>{notice.text}</Text> : null}

            <Text style={s.section}>Saved logins</Text>
            {logins.length === 0 ? (
              <Text style={s.hint}>No saved logins yet.</Text>
            ) : (
              logins.map((l) => {
                const meta = providerMeta(l.provider);
                const active = activeId === l.id;
                return (
                  <View key={l.id} testID={`saved-login-${l.label}`} style={s.row}>
                    <Ionicons name={meta.icon} size={22} color={Colors.accent} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={s.rowTitle} numberOfLines={1}>{l.label}</Text>
                      <Text style={s.hint} numberOfLines={1}>{meta.label}{active ? " · Active" : ""}</Text>
                    </View>
                    <Pressable onPress={() => { void switchAccount(l.id, l.label, l.loginUrl); }} accessibilityRole="button" accessibilityLabel={`Use ${l.label}`} style={s.rowBtn}>
                      <Text style={s.done}>{active ? "Open" : "Use"}</Text>
                    </Pressable>
                    <Pressable onPress={() => removeLogin(l.id)} accessibilityRole="button" accessibilityLabel={`Remove ${l.label}`} style={s.rowBtn}>
                      <Ionicons name="trash-outline" size={20} color={Colors.danger} />
                    </Pressable>
                  </View>
                );
              })
            )}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: Colors.bg },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: Colors.border },
  title: { flex: 1, fontFamily: Fonts.semiBold, fontSize: 17, color: Colors.text },
  icon: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  done: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.accent },
  content: { padding: 16, gap: 12 },
  section: { fontFamily: Fonts.semiBold, fontSize: 13, color: Colors.sub, textTransform: "uppercase", paddingTop: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44, paddingHorizontal: 14, borderRadius: 22, borderWidth: StyleSheet.hairlineWidth, borderColor: Colors.border },
  chipOn: { backgroundColor: Colors.accent, borderColor: Colors.accent },
  chipText: { fontFamily: Fonts.medium, fontSize: 15, color: Colors.accent },
  input: { minHeight: 46, backgroundColor: Colors.card, borderRadius: 10, paddingHorizontal: 12, fontFamily: Fonts.regular, fontSize: 16, color: Colors.text },
  btn: { minHeight: 46, paddingHorizontal: 20, borderRadius: 12, backgroundColor: Colors.accent, alignItems: "center", justifyContent: "center" },
  btnText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
  btnAlt: { backgroundColor: Colors.card },
  btnAltText: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.accent },
  hint: { fontFamily: Fonts.regular, fontSize: 13, color: Colors.sub },
  ok: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.green },
  err: { fontFamily: Fonts.medium, fontSize: 14, color: Colors.danger },
  row: { flexDirection: "row", alignItems: "center", gap: 10, backgroundColor: Colors.card, borderRadius: 12, paddingHorizontal: 12, minHeight: 56 },
  rowTitle: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.text },
  rowBtn: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 14 },
  spin: { position: "absolute", top: 16, alignSelf: "center" },
  foot: { fontFamily: Fonts.regular, fontSize: 11, color: Colors.sub, paddingHorizontal: 12, paddingTop: 4 },
});
