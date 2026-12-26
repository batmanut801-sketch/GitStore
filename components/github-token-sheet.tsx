import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Colors, Radius, SCREEN_PAD } from "@/constants/theme";
import { Fonts } from "@/constants/Typography";
import { checkRateLimit, RATE_LIMIT_MESSAGE, logGithubError } from "@/lib/github";
import { useAppStore } from "@/store/useAppStore";
import { useGithubStatus } from "@/store/useGithubStatus";
import { useResetOnOpen } from "@/lib/use-reset-on-open";

const fmt = (n: number) => n.toLocaleString("en-US");

export const useQuotaLabel = (): string => {
  const token = useAppStore((s) => s.token);
  const useToken = useAppStore((s) => s.useToken);
  const { limit, remaining } = useGithubStatus();
  if (!token || !useToken) return "No token · Manual Search works without one";
  const base = `PAT Active - ${fmt(limit ?? 5000)} req/hr`;
  return remaining !== null ? `${base} · ${fmt(remaining)} / ${fmt(limit ?? 5000)} left` : base;
};

/** Header pill showing token state (None / Active / Off); opens the token sheet. */
export function TokenPill({ onPress }: { onPress: () => void }) {
  const token = useAppStore((s) => s.token);
  const useToken = useAppStore((s) => s.useToken);
  const state = !token ? "None" : useToken ? "Active" : "Off";
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`GitHub token settings, token ${state}`} style={styles.pill}>
      <View style={[styles.dot, { backgroundColor: token && useToken ? Colors.green : Colors.sub }]} />
      <Ionicons name="key" size={14} color={Colors.accent} />
      <Text style={styles.pillText}>Token: {state}</Text>
    </Pressable>
  );
}

/** Banner shown when GitHub answered 401/403/429, with a 1-tap path to the token sheet. */
export function TokenProblemBanner({ onConfigure, onSignIn }: { onConfigure: () => void; onSignIn?: () => void }) {
  const problem = useGithubStatus((s) => s.problem);
  const token = useAppStore((s) => s.token);
  if (!problem) return null;
  const msg =
    problem === "auth"
      ? "GitHub rejected your token (401)."
      : token
        ? "GitHub denied the request (403) — rate limit or token permissions."
        : RATE_LIMIT_MESSAGE;
  return (
    <View style={styles.banner} accessibilityRole="alert">
      <Ionicons name="warning" size={20} color={Colors.danger} />
      <Text style={styles.bannerText} selectable>{msg}</Text>
      <Pressable onPress={onConfigure} accessibilityRole="button" style={styles.bannerBtn}>
        <Text style={styles.bannerBtnText}>Configure Token</Text>
      </Pressable>
      {onSignIn ? (
        <Pressable testID="banner-github-signin" onPress={onSignIn} accessibilityRole="button" style={styles.bannerBtn}>
          <Text style={styles.bannerBtnText}>Accounts & sign-in</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function GithubTokenSheet({ visible, onClose, onSignIn }: { visible: boolean; onClose: () => void; onSignIn?: () => void }) {
  const insets = useSafeAreaInsets();
  const token = useAppStore((s) => s.token);
  const setToken = useAppStore((s) => s.setToken);
  const useToken = useAppStore((s) => s.useToken);
  const setUseToken = useAppStore((s) => s.setUseToken);
  const label = useQuotaLabel();
  const savedLogins = useAppStore((s) => s.savedLogins);
  const activeLoginId = useAppStore((s) => s.activeLoginId);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useResetOnOpen(visible, () => {
    setDraft("");
    setError(null);
  });

  useEffect(() => {
    if (visible) {
      checkRateLimit(useToken ? token || undefined : undefined).catch((e) => logGithubError("Rate limit check failed", e));
    }
  }, [visible, token, useToken]);

  const save = useCallback(async () => {
    const value = draft.trim();
    if (!value) {
      setError("Paste a personal access token first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await checkRateLimit(value);
      setToken(value);
      setDraft("");
    } catch (e) {
      logGithubError("Token validation failed", e);
      setError(e instanceof Error ? e.message : "Could not verify the token.");
    } finally {
      setBusy(false);
    }
  }, [draft, setToken]);

  const clear = useCallback(() => {
    setToken("");
    useGithubStatus.setState({ problem: null, limit: null, remaining: null });
    checkRateLimit().catch((e) => logGithubError("Rate limit check failed", e));
  }, [setToken]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.fill}>
        <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close token sheet" />
        <View style={styles.sheet}>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={[styles.content, { paddingBottom: 40 + insets.bottom }]}>
          <View style={styles.head}>
            <Text style={styles.title}>GitHub Token</Text>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel="Done" style={styles.done}>
              <Text style={styles.pillText}>Done</Text>
            </Pressable>
          </View>
          <View style={styles.status}>
            <View style={[styles.dot, { backgroundColor: token && useToken ? Colors.green : Colors.sub }]} />
            <Text style={styles.statusText} selectable>{label}</Text>
          </View>
          <View style={styles.toggleRow}>
            <View style={{ flex: 1 }}>
              <Text style={styles.statusText}>Use GitHub Token</Text>
              <Text style={styles.help}>{useToken ? "Enabled" : "Disabled — token-free mode"}</Text>
            </View>
            <Switch value={useToken} onValueChange={setUseToken} accessibilityLabel="Use GitHub Token" />
          </View>
          <Text style={styles.help}>
            Manual Search and the GitHub browser work without a token. A personal access token raises GitHub&apos;s limit from 60 to 5,000 requests/hr. No scopes are needed for public repos. It is stored on this device only.
          </Text>
          <TextInput
            value={draft}
            onChangeText={(t) => { setDraft(t); setError(null); }}
            placeholder={token ? "Replace token (ghp_…)" : "ghp_… or github_pat_…"}
            placeholderTextColor={Colors.sub}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel="GitHub personal access token"
            style={styles.input}
          />
          {error ? <Text style={styles.err} selectable>{error}</Text> : null}
          <View style={styles.actions}>
            <Pressable onPress={save} disabled={busy} accessibilityRole="button" style={[styles.primary, busy && { opacity: 0.6 }]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Save & Verify</Text>}
            </Pressable>
            {token ? (
              <Pressable onPress={clear} accessibilityRole="button" style={styles.secondary}>
                <Text style={styles.clearText}>Clear Token</Text>
              </Pressable>
            ) : null}
          </View>
          {savedLogins.length > 0 ? (
            <View style={styles.status}>
              <View style={{ flex: 1 }}>
                <Text style={styles.statusText}>Saved logins</Text>
                {savedLogins.map((l) => (
                  <Text key={l.id} testID={`saved-login-${l.label}`} style={styles.help} numberOfLines={1}>
                    {l.label} · {l.provider}{activeLoginId === l.id ? " · Active" : ""}
                  </Text>
                ))}
              </View>
            </View>
          ) : null}
          {onSignIn ? (
            <Pressable testID="token-github-signin" onPress={onSignIn} accessibilityRole="button" style={styles.secondary}>
              <Text style={styles.pillText}>Accounts & sign-in (GitHub, Google, other)</Text>
            </Pressable>
          ) : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: Colors.overlay },
  sheet: { backgroundColor: Colors.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: "92%" },
  content: { padding: SCREEN_PAD, gap: 12 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontFamily: Fonts.bold, fontSize: 22, lineHeight: 28, color: Colors.text },
  done: { minHeight: 44, justifyContent: "center" },
  status: { flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: Colors.card, borderRadius: 12, padding: 12 },
  statusText: { flex: 1, fontFamily: Fonts.semiBold, fontSize: 15, lineHeight: 22, color: Colors.text },
  dot: { width: 8, height: 8, borderRadius: 4 },
  toggleRow: { flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: Colors.card, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 14, minHeight: 64 },
  help: { fontFamily: Fonts.regular, fontSize: 13, lineHeight: 19, color: Colors.sub },
  input: { minHeight: 46, backgroundColor: Colors.card, borderRadius: 10, paddingHorizontal: 12, fontFamily: Fonts.regular, fontSize: 16, color: Colors.text },
  err: { fontFamily: Fonts.medium, fontSize: 13, color: Colors.danger },
  actions: { gap: 8 },
  primary: { minHeight: 46, borderRadius: 12, backgroundColor: Colors.accent, alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: Fonts.semiBold, fontSize: 16, color: "#fff" },
  secondary: { minHeight: 44, alignItems: "center", justifyContent: "center" },
  clearText: { fontFamily: Fonts.semiBold, fontSize: 16, color: Colors.danger },
  pill: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: Radius.pill, backgroundColor: Colors.card },
  pillText: { fontFamily: Fonts.semiBold, fontSize: 15, color: Colors.accent },
  banner: { marginHorizontal: SCREEN_PAD, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, padding: 12, borderRadius: 12, backgroundColor: Colors.card },
  bannerText: { flex: 1, minWidth: 180, fontFamily: Fonts.medium, fontSize: 14, color: Colors.danger },
  bannerBtn: { minHeight: 44, paddingHorizontal: 14, borderRadius: Radius.pill, backgroundColor: Colors.accent, justifyContent: "center" },
  bannerBtnText: { fontFamily: Fonts.semiBold, fontSize: 14, color: "#fff" },
});
