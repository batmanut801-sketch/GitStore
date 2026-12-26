import type CookieManagerType from "@react-native-cookies/cookies";
import * as SecureStore from "expo-secure-store";

const isWeb = process.env.EXPO_OS === "web";

/** Loaded only on phones: the library throws as soon as it is imported on web. */
const cookieManager = (): typeof CookieManagerType => require("@react-native-cookies/cookies").default;
const GITHUB_URL = "https://github.com";
const key = (loginId: string) => `gitstore_session_${loginId.replace(/[^A-Za-z0-9._-]/g, "_")}`;

export interface StoredCookie {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  expires?: string;
}

/** GitHub session cookie header used by the app's own requests (empty when signed out). */
let cookieHeader = "";
export const getSessionCookieHeader = (): string => cookieHeader;
export const hasGithubSession = (): boolean => cookieHeader.length > 0;

const headerOf = (cookies: StoredCookie[]): string =>
  cookies.some((c) => c.name === "user_session" || c.name === "logged_in")
    ? cookies.map((c) => `${c.name}=${c.value}`).join("; ")
    : "";

/** Reads github.com cookies from the in-app browser's jar and keeps them for the app's requests. */
export const readBrowserSession = async (): Promise<StoredCookie[]> => {
  if (isWeb) return [];
  try {
    const all = await cookieManager().get(GITHUB_URL, true);
    return Object.values(all).map((c) => ({
      name: c.name,
      value: c.value,
      domain: c.domain,
      path: c.path,
      secure: c.secure,
      httpOnly: c.httpOnly,
      expires: c.expires,
    }));
  } catch (e) {
    console.warn("Reading browser session failed", e instanceof Error ? e.message : "error");
    return [];
  }
};

export const activateCookies = (cookies: StoredCookie[]): void => {
  cookieHeader = headerOf(cookies);
};

/** Saves the browser's current GitHub session for one saved login. Returns true when signed in. */
export const captureSessionFor = async (loginId: string): Promise<boolean> => {
  if (isWeb) return false;
  const cookies = await readBrowserSession();
  if (!headerOf(cookies)) return false;
  try {
    await SecureStore.setItemAsync(key(loginId), JSON.stringify(cookies));
  } catch (e) {
    console.warn("Saving session failed", e instanceof Error ? e.message : "error");
    return false;
  }
  activateCookies(cookies);
  return true;
};

export const forgetSession = async (loginId: string): Promise<void> => {
  if (isWeb) return;
  try {
    await SecureStore.deleteItemAsync(key(loginId));
  } catch (e) {
    console.warn("Removing session failed", e instanceof Error ? e.message : "error");
  }
};

/**
 * Makes a saved login's session the active one: replaces github.com cookies in the browser's jar
 * with that account's. Returns "restored", "none" (nothing saved for it) or "failed".
 */
export const switchSession = async (loginId: string | null): Promise<"restored" | "none" | "failed"> => {
  if (isWeb) return "none";
  try {
    await cookieManager().clearByName(GITHUB_URL, "user_session").catch(() => undefined);
    await cookieManager().clearByName(GITHUB_URL, "logged_in").catch(() => undefined);
    const raw = loginId ? await SecureStore.getItemAsync(key(loginId)) : null;
    const cookies: StoredCookie[] = raw ? (JSON.parse(raw) as StoredCookie[]) : [];
    if (cookies.length === 0) {
      activateCookies([]);
      return "none";
    }
    for (const c of cookies) {
      await cookieManager().set(
        GITHUB_URL,
        { name: c.name, value: c.value, domain: c.domain, path: c.path ?? "/", secure: c.secure, httpOnly: c.httpOnly, expires: c.expires },
        true,
      );
    }
    activateCookies(cookies);
    return "restored";
  } catch (e) {
    console.warn("Switching session failed", e instanceof Error ? e.message : "error");
    return "failed";
  }
};

/** Loads the active login's session at app start. */
export const restoreSession = async (loginId: string | null): Promise<void> => {
  if (!loginId || isWeb) return;
  try {
    const raw = await SecureStore.getItemAsync(key(loginId));
    activateCookies(raw ? (JSON.parse(raw) as StoredCookie[]) : []);
  } catch (e) {
    console.warn("Restoring session failed", e instanceof Error ? e.message : "error");
  }
};
