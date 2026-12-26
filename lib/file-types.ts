import type { FileType, FileTypeFilter, IpaRelease } from "@/store/types";

export interface FileTypeMeta {
  label: string;
  ext: string;
  color: string;
  tint: string;
}

const BUILTIN_META: Record<string, FileTypeMeta> = {
  ipa: { label: "IPA", ext: ".ipa", color: "#007AFF", tint: "rgba(0,122,255,0.14)" },
  deb: { label: "DEB", ext: ".deb", color: "#5856D6", tint: "rgba(88,86,214,0.16)" },
  dylib: { label: "DYLIB", ext: ".dylib", color: "#E08600", tint: "rgba(255,149,0,0.18)" },
};

export const DEFAULT_FILE_TYPES: FileType[] = ["ipa"];

let enabledTypes: FileType[] = [...DEFAULT_FILE_TYPES];

/** Keeps scanning code in step with the types the person configured in the store. */
export const setEnabledFileTypes = (types: FileType[]): void => {
  enabledTypes = [...types];
};
export const getEnabledFileTypes = (): FileType[] => enabledTypes;

/** Normalises user input like ".TIPA " to "tipa"; null when it is not a plain extension. */
export const normalizeFileType = (raw: string): FileType | null => {
  const t = raw.trim().toLowerCase().replace(/^\.+/, "");
  return /^[a-z0-9][a-z0-9_-]{0,15}$/.test(t) ? t : null;
};

export const fileTypeMeta = (type: FileType): FileTypeMeta =>
  BUILTIN_META[type] ?? { label: type.toUpperCase(), ext: `.${type}`, color: "#34C759", tint: "rgba(52,199,89,0.16)" };

/** Filter chips: All plus every configured type. */
export const filterOptions = (types: FileType[]): { value: FileTypeFilter; label: string }[] => [
  { value: "all", label: "All" },
  ...types.map((t) => ({ value: t, label: `${fileTypeMeta(t).label} (${fileTypeMeta(t).ext})` })),
];

/** File type of an asset name or URL among `allowed` (default: configured types), or null. */
export const fileTypeFromName = (value: string | undefined, allowed: FileType[] = enabledTypes): FileType | null => {
  const clean = (value ?? "").trim().replace(/[?#].*$/, "").toLowerCase();
  return allowed.find((t) => clean.endsWith(fileTypeMeta(t).ext)) ?? null;
};

const ALL_KNOWN = (): FileType[] => [...new Set([...enabledTypes, "ipa", "deb", "dylib"])];

/** Type of a stored release; old records without the field are .ipa. */
export const releaseFileType = (r: Pick<IpaRelease, "fileType" | "ipaName" | "ipaUrl"> | undefined | null): FileType =>
  r?.fileType ?? fileTypeFromName(r?.ipaName, ALL_KNOWN()) ?? fileTypeFromName(r?.ipaUrl, ALL_KNOWN()) ?? "ipa";

export const matchesFilter = (r: IpaRelease, filter: FileTypeFilter): boolean => (filter === "all" ? enabledTypes.includes(releaseFileType(r)) : releaseFileType(r) === filter);

/** Release id: unchanged for .ipa so saved records keep matching, suffixed for other types. */
export const releaseId = (appId: string, tag: string, type: FileType): string => (type === "ipa" ? `${appId}@${tag}` : `${appId}@${tag}#${type}`);

const PRE_RE = /(^|[^a-z])(alpha|beta|rc\d*|preview|dev|pre|nightly)([^a-z]|$)/i;

/** True for GitHub-flagged pre-releases and tags or file names that say beta, alpha, rc, preview, dev or pre. */
export const isPrerelease = (r: Pick<IpaRelease, "prerelease" | "versionTag" | "ipaName"> | undefined | null): boolean =>
  Boolean(r) && (r?.prerelease === true || PRE_RE.test(r?.versionTag ?? "") || PRE_RE.test(r?.ipaName ?? ""));
