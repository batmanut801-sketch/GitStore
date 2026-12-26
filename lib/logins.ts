export type LoginProvider = "github" | "google" | "apple" | "custom";

export interface SavedLogin {
  id: string;
  provider: LoginProvider;
  /** Username, email or any name the person gives the account. */
  label: string;
  loginUrl: string;
  savedAt: string;
}

export const PROVIDERS: { id: LoginProvider; label: string; url: string; icon: "logo-github" | "logo-google" | "logo-apple" | "globe-outline" }[] = [
  { id: "github", label: "GitHub", url: "https://github.com/login", icon: "logo-github" },
  { id: "google", label: "Google", url: "https://accounts.google.com/", icon: "logo-google" },
  { id: "apple", label: "Apple", url: "https://appleid.apple.com/sign-in", icon: "logo-apple" },
  { id: "custom", label: "Other", url: "", icon: "globe-outline" },
];

export const providerMeta = (id: LoginProvider) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[3];

/** Returns a normalised https URL, or null when the text is not a usable web address. */
export const normalizeLoginUrl = (raw: string): string | null => {
  const t = raw.trim();
  if (!t) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t : `https://${t}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (!u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
};
