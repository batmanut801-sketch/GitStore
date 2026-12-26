import type { StoreLink } from "@/store/types";

const URL_RE = /(?:https?|altstore|sidestore|itms-services|itms-apps):\/\/[^\s)<>"'\]]+/gi;

const classify = (url: string): StoreLink["kind"] | null => {
  const u = url.toLowerCase();
  if (/^(altstore|sidestore):\/\//.test(u)) return u.startsWith("altstore") ? "altstore" : "sidestore";
  if (u.startsWith("itms-services://") || u.startsWith("itms-apps://")) return "appstore";
  if (/(^|\/\/)(apps|itunes)\.apple\.com\//.test(u) || /testflight\.apple\.com/.test(u)) return "appstore";
  if (/altstore\.io|\/altstore[^/]*\.json|apps\.json|source\.json/.test(u) && /altstore|\.json/.test(u)) return "altstore";
  if (/sidestore\.io/.test(u)) return "sidestore";
  if (/\.ipa(\?|#|$)/.test(u)) return "ipa";
  return null;
};

export const STORE_LINK_LABEL: Record<StoreLink["kind"], string> = {
  appstore: "App Store",
  altstore: "AltStore",
  sidestore: "SideStore",
  ipa: "Direct .ipa",
};

/** App Store, AltStore, SideStore and direct .ipa links found in text (release notes, descriptions, pages). */
export const extractStoreLinks = (...texts: (string | null | undefined)[]): StoreLink[] => {
  const seen = new Set<string>();
  const out: StoreLink[] = [];
  for (const text of texts) {
    if (!text) continue;
    for (const m of text.replace(/&amp;/g, "&").matchAll(URL_RE)) {
      const url = m[0].replace(/[.,;:!]+$/, "");
      const kind = classify(url);
      if (!kind || seen.has(url)) continue;
      seen.add(url);
      out.push({ kind, url });
      if (out.length >= 8) return out;
    }
  }
  return out;
};
