/** Ways to open a release file. "ask" means the sheet waits for a pick every time. */
export type OpenMethod = "altstore" | "sidestore" | "trollstore" | "custom" | "downloader" | "browser";
export type OpenPreference = OpenMethod | "ask";

export interface OpenMethodMeta {
  id: OpenMethod;
  label: string;
  icon: "cube-outline" | "layers-outline" | "phone-portrait-outline" | "link-outline" | "cloud-download-outline" | "globe-outline";
  hint: string;
}

export const OPEN_METHODS: OpenMethodMeta[] = [
  { id: "downloader", label: "Built-in downloader", icon: "cloud-download-outline", hint: "Any file type, in pieces, with a speed limit" },
  { id: "altstore", label: "AltStore", icon: "cube-outline", hint: "altstore://" },
  { id: "sidestore", label: "SideStore", icon: "layers-outline", hint: "sidestore://" },
  { id: "trollstore", label: "TrollStore", icon: "phone-portrait-outline", hint: "apple-magnifier://" },
  { id: "custom", label: "Custom URL scheme", icon: "link-outline", hint: "Your own scheme, e.g. myapp://install?url={url}" },
  { id: "browser", label: "Open in browser", icon: "globe-outline", hint: "Hands the link to Safari or your browser" },
];

export const methodLabel = (id: OpenPreference): string =>
  id === "ask" ? "Ask every time" : (OPEN_METHODS.find((m) => m.id === id)?.label ?? id);

/** Opens TrollStore's installer for a direct package URL. */
export const trollStoreUrl = (fileUrl: string): string =>
  `apple-magnifier://install?url=${encodeURIComponent(fileUrl)}`;

export const altStoreUrl = (fileUrl: string): string => `altstore://install?url=${encodeURIComponent(fileUrl)}`;
export const sideStoreUrl = (fileUrl: string): string => `sidestore://install?url=${encodeURIComponent(fileUrl)}`;

/** Fills a custom scheme template; {url} is the encoded link. A template without {url} gets it appended. */
export const customSchemeUrl = (template: string, fileUrl: string): string | null => {
  const t = template.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(t)) return null;
  const enc = encodeURIComponent(fileUrl);
  return t.includes("{url}") ? t.split("{url}").join(enc) : `${t}${enc}`;
};

export const schemeUrlFor = (method: OpenMethod, fileUrl: string, customTemplate: string): string | null => {
  switch (method) {
    case "altstore": return altStoreUrl(fileUrl);
    case "sidestore": return sideStoreUrl(fileUrl);
    case "trollstore": return trollStoreUrl(fileUrl);
    case "custom": return customSchemeUrl(customTemplate, fileUrl);
    default: return null;
  }
};

const VALID_METHODS: string[] = OPEN_METHODS.map((m) => m.id);

/** Drops saved choices that are no longer an option (for example a removed store). */
export const sanitizeOpenPreference = (v: unknown): OpenPreference =>
  v === "ask" || (typeof v === "string" && VALID_METHODS.includes(v)) ? (v as OpenPreference) : "ask";

export const sanitizeOpenWithByApp = (v: unknown): Record<string, OpenMethod> => {
  const out: Record<string, OpenMethod> = {};
  if (v && typeof v === "object") {
    for (const [k, m] of Object.entries(v as Record<string, unknown>)) {
      if (typeof m === "string" && VALID_METHODS.includes(m)) out[k] = m as OpenMethod;
    }
  }
  return out;
};
